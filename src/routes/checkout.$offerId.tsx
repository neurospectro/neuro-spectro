import { MERCADOPAGO_PUBLIC_KEY } from "@/lib/mercadopago";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CheckCircle2, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getOffer, formatBRL } from "@/lib/offers";
import { supabase } from "@/lib/supabase";
import "@/styles/mercadopago.css";

declare global {
  interface Window {
    MercadoPago?: new (publicKey: string, options?: { locale?: string }) => {
      bricks: () => {
        create: (
          type: string,
          container: string,
          settings: Record<string, unknown>,
        ) => Promise<{ unmount: () => void }>;
      };
    };
  }
}

export const Route = createFileRoute("/checkout/$offerId")({
  head: () => ({ meta: [{ name: "robots", content: "noindex,nofollow,noarchive" }] }),
  component: Checkout,
});

const mpScriptId = "mercadopago-js-v2";
const SUPABASE_URL = "https://lihduwskppoxjnuwndnp.supabase.co";

function loadMercadoPagoScript() {
  return new Promise<void>((resolve, reject) => {
    if (window.MercadoPago) {
      resolve();
      return;
    }

    const fail = () =>
      reject(
        new Error(
          "Não foi possível carregar o Checkout Transparente do Mercado Pago. Verifique a Public Key e o carregamento do SDK.",
        ),
      );

    const existing = document.getElementById(mpScriptId) as HTMLScriptElement | null;
    if (existing) {
      const timeout = window.setTimeout(fail, 12000);
      existing.addEventListener(
        "load",
        () => {
          window.clearTimeout(timeout);
          if (window.MercadoPago) resolve();
          else fail();
        },
        { once: true },
      );
      existing.addEventListener(
        "error",
        () => {
          window.clearTimeout(timeout);
          fail();
        },
        { once: true },
      );
      // If the script was already loaded before listeners were attached, don't
      // leave the checkout stuck on the loading state.
      window.setTimeout(() => {
        if (window.MercadoPago) {
          window.clearTimeout(timeout);
          resolve();
        }
      }, 0);
      return;
    }

    // Abre a conexão com o CDN antes de iniciar o download do SDK.
    // Isso reduz o tempo de DNS/TLS/TCP no primeiro carregamento do checkout.
    for (const href of ["https://sdk.mercadopago.com", "https://*.mercadopago.com"]) {
      if (!document.head.querySelector(`link[rel="preconnect"][href="${href}"]`)) {
        const link = document.createElement("link");
        link.rel = "preconnect";
        link.href = href;
        link.crossOrigin = "anonymous";
        document.head.appendChild(link);
      }
    }

    const script = document.createElement("script");
    script.id = mpScriptId;
    script.src = "https://sdk.mercadopago.com/js/v2";
    script.async = true;
    script.setAttribute("fetchpriority", "high");
    const timeout = window.setTimeout(fail, 12000);
    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.MercadoPago) resolve();
      else fail();
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      fail();
    };
    document.head.appendChild(script);
  });
}

function Checkout() {
  const { offerId } = Route.useParams();
  const navigate = useNavigate();
  const offer = getOffer(offerId);
  const isPreviewEnvironment =
    typeof window !== "undefined" && window.location.hostname.endsWith(".workers.dev");
  const brickRef = useRef<{ unmount: () => void } | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pix, setPix] = useState<{ qrCode: string | null; qrCodeBase64: string | null; ticketUrl: string | null } | null>(null);
  const [pixEmail, setPixEmail] = useState("");
  const [pixEmailStatus, setPixEmailStatus] = useState("");
  const [pixProcessing, setPixProcessing] = useState(false);

  const generatePix = async () => {
    if (isPreviewEnvironment) {
      setError("O checkout está desativado no ambiente de prévia. Nenhum pagamento real será iniciado.");
      return;
    }
    const email = pixEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setPixEmailStatus("Digite um e-mail válido para gerar o Pix.");
      return;
    }
    if (!offer || !supabase) {
      setError("Não foi possível iniciar o pagamento agora. Recarregue a página e tente novamente.");
      return;
    }
    setPixProcessing(true);
    setError("");
    setSuccess("");
    setPix(null);
    setPixEmailStatus("");
    try {
      const { data: current } = await supabase.auth.getSession();
      let token = current.session?.access_token;
      if (!token) {
        const anonymous = await supabase.auth.signInAnonymously();
        if (anonymous.error || !anonymous.data.session) {
          throw new Error("Não foi possível iniciar sua sessão de compra. Tente novamente.");
        }
        token = anonymous.data.session.access_token;
      }
      const response = await fetch(
        `${SUPABASE_URL}/functions/v1/process-payment`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            offerId: offer.id,
            formData: {
              payment_type_id: "bank_transfer",
              payment_method_id: "pix",
              payer: { email },
            },
          }),
        },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "Não foi possível gerar o Pix.");
      if (!result.pix) throw new Error("O Mercado Pago não retornou os dados do Pix. Tente novamente.");
      setPix(result.pix);
      setPixEmailStatus("Pix gerado. Você já pode pagar agora pelo QR Code ou Copia e Cola.");
      setSuccess("Pix pronto para pagamento. Pague agora pelo QR Code ou Copia e Cola.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Não foi possível gerar o Pix.");
    } finally {
      setPixProcessing(false);
    }
  };

  useEffect(() => {
    if (!offer) return;

    let cancelled = false;

    const mountBrick = async () => {
      if (isPreviewEnvironment) {
        setLoading(false);
        return;
      }
      try {
        const publicKey = MERCADOPAGO_PUBLIC_KEY;
        if (!publicKey) throw new Error("O Mercado Pago ainda não está configurado no ambiente.");

        // O Payment Brick pode ser renderizado sem autenticação.
        // Não bloqueamos a montagem do checkout esperando uma sessão do Supabase:
        // a sessão só é necessária quando o cliente envia o pagamento.
        const sessionPromise = supabase?.auth.getSession().catch(() => null);
        await loadMercadoPagoScript();

        if (cancelled || !window.MercadoPago) return;

        const sessionResult = await sessionPromise;
        const sessionUser = sessionResult?.data?.session?.user;
        const checkoutEmail = sessionUser?.email?.trim() ||
          `checkout-${sessionUser?.id ?? crypto.randomUUID()}@neurospectro.app`;

        const mp = new window.MercadoPago(publicKey, { locale: "pt-BR" });
        const bricksBuilder = mp.bricks();

        const createBrickPromise = bricksBuilder.create("payment", "paymentBrick_container", {
          initialization: {
            amount: offer.totalCents / 100,
            payer: { email: checkoutEmail },
          },
          customization: {
            visual: {
              style: {
                theme: "default",
                customVariables: {
                  textPrimaryColor: "#18212f",
                  textSecondaryColor: "#667085",
                  formBackgroundColor: "#ffffff",
                  inputBackgroundColor: "#ffffff",
                  baseColor: "#0f766e",
                  outlinePrimaryColor: "#0f766e",
                  buttonTextColor: "#ffffff",
                  fontWeightNormal: "400",
                  fontWeightSemiBold: "600",
                  borderRadiusSmall: "10px",
                  borderRadiusMedium: "14px",
                  borderRadiusLarge: "18px",
                  formPadding: "4px",
                },
              },
              texts: {
                formTitle: "Escolha como pagar",
                formSubmit: "Pagar com segurança",
              },
            },
            paymentMethods: {
              creditCard: "all",
              debitCard: "all",
            },
          },
          callbacks: {
            onReady: () => {
              if (!cancelled) setLoading(false);
            },
            onSubmit: async ({
              selectedPaymentMethod,
              formData,
            }: {
              selectedPaymentMethod: string;
              formData: Record<string, unknown>;
            }) => {
              setError("");
              setSuccess("");
              setPix(null);
              setProcessing(true);

              try {
                if (isPreviewEnvironment) {
                  throw new Error("O checkout está desativado no ambiente de prévia. Nenhum pagamento real será iniciado.");
                }
                if (!supabase) throw new Error("O serviço de autenticação não está configurado.");
                let { data: current } = await supabase.auth.getSession();
                let token = current.session?.access_token;

                if (!token) {
                  const anonymous = await supabase.auth.signInAnonymously();
                  if (anonymous.error || !anonymous.data.session) {
                    throw new Error("Não foi possível iniciar sua sessão de compra. Tente novamente.");
                  }
                  current = anonymous.data;
                  token = anonymous.data.session.access_token;
                }

                const normalizedFormData = {
                  ...formData,
                  payment_type_id:
                    formData["payment_type_id"] ?? selectedPaymentMethod,
                };

                const payerEmail = String(
                  (normalizedFormData as { payer?: { email?: string } })?.payer?.email ?? "",
                ).trim();

                // O e-mail informado no Pix é enviado diretamente ao backend/Mercado Pago.
                // Não vinculamos o e-mail à autenticação do Supabase neste momento,
                // para que o pagamento não seja bloqueado por confirmação de e-mail.
                void payerEmail;

                const response = await fetch(
                  `${SUPABASE_URL}/functions/v1/process-payment`,
                  {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({ offerId: offer.id, formData: normalizedFormData }),
                  },
                );

                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.detail ? `${result.error ?? "Não foi possível processar o pagamento."} ${result.detail}` : (result.error ?? "Não foi possível processar o pagamento."));

                if (result.pix) setPix(result.pix);

                if (result.paymentStatus === "processed" || result.paymentStatus === "approved") {
                  setSuccess("Pagamento aprovado. Vamos preparar seu acesso.");
                  window.setTimeout(() => void navigate({ to: "/pos-compra" }), 900);
                } else if (result.paymentStatus === "action_required" || result.paymentStatus === "pending") {
                  setSuccess("Pagamento criado. Aguarde a confirmação do Mercado Pago para liberar o acesso.");
                } else {
                  setSuccess("Pagamento enviado para processamento.");
                }
              } catch (submitError) {
                setError(submitError instanceof Error ? submitError.message : "Não foi possível processar o pagamento.");
                throw submitError;
              } finally {
                setProcessing(false);
              }
            },
            onError: (brickError: unknown) => {
              console.error("Mercado Pago Brick:", brickError);
              setError("O formulário de pagamento encontrou um problema. Confira os dados e tente novamente.");
              setProcessing(false);
            },
          },
          });

        // Do not leave the page waiting forever if the SDK or an iframe stalls.
        // If create() finishes after the timeout, immediately destroy the late
        // Brick instead of allowing a hidden instance to remain mounted.
        const brick = await new Promise<Awaited<typeof createBrickPromise>>((resolve, reject) => {
          const timeout = window.setTimeout(
            () => reject(new Error("O checkout do Mercado Pago demorou mais que o esperado para carregar.")),
            10000,
          );

          createBrickPromise.then(
            (createdBrick) => {
              window.clearTimeout(timeout);
              if (cancelled) {
                createdBrick.unmount();
                return;
              }
              resolve(createdBrick);
            },
            (createError) => {
              window.clearTimeout(timeout);
              reject(createError);
            },
          );
        });

        if (cancelled) {
          brick.unmount();
          return;
        }

        brickRef.current = brick;
        // The SDK can render the Brick successfully even if its onReady callback
        // is delayed or not emitted in some mobile/browser environments.
        setLoading(false);
      } catch (mountError) {
        if (!cancelled) {
          setLoading(false);
          setError(
            mountError instanceof Error
              ? mountError.message
              : "Não foi possível carregar o checkout.",
          );
        }
      }
    };

    void mountBrick();

    return () => {
      cancelled = true;
      brickRef.current?.unmount();
      brickRef.current = null;
    };
  }, [offer?.id, offer?.totalCents, navigate, isPreviewEnvironment]);

  if (!offer) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background px-5">
        <div className="text-center">
          <h1 className="font-display text-2xl font-semibold text-ink">Oferta não encontrada</h1>
          <Link to="/avaliacao" className="mt-5 inline-block text-primary">Voltar para a avaliação</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-[100dvh] bg-slate-50/70 px-3 py-5 font-sans sm:px-5 sm:py-10">
      <div className="mx-auto w-full max-w-5xl">
        <Link to="/avaliacao" className="text-sm text-muted-foreground hover:text-foreground">← Voltar</Link>

        <div className="mt-4 rounded-[1.5rem] border border-border bg-card p-4 shadow-[0_20px_60px_-28px_rgba(15,23,42,0.28)] sm:mt-6 sm:rounded-[2rem] sm:p-8 lg:p-10">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-primary">Checkout NeuroSpectro</p>
          <h1 className="mt-2 max-w-xl font-display text-[1.65rem] font-semibold leading-tight text-ink sm:mt-3 sm:text-3xl">{offer.name}</h1>
          <p className="mt-2 text-sm leading-5 text-muted-foreground sm:mt-3 sm:text-base">{offer.description}</p>

          {offer.referenceCents && (
            <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:mt-6 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Condição promocional</p>
              <div className="mt-2 flex items-end gap-3">
                <span className="text-lg text-muted-foreground line-through">{formatBRL(offer.referenceCents)}</span>
                <span className="text-3xl font-bold text-ink">{formatBRL(offer.totalCents)}</span>
              </div>
            </div>
          )}

          {isPreviewEnvironment ? (
            <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-900">
              <p className="font-semibold">Checkout desativado neste ambiente de prévia</p>
              <p className="mt-1">O login e a navegação podem ser testados aqui, mas Pix e cartão não serão carregados nem enviados ao Mercado Pago. Nenhuma cobrança real será criada.</p>
            </div>
          ) : (
            <>
          <div className="mt-4 sm:mt-6">
            <p className="text-sm font-semibold text-ink">Pix</p>
            <p className="mt-1 text-xs text-muted-foreground">Informe seu e-mail e gere o Pix para pagar agora, sem esperar um e-mail posterior.</p>
          </div>

          {!pix && (
            <div className="mt-4 rounded-2xl border border-primary/20 bg-white p-4 shadow-sm sm:p-5">
              <label htmlFor="pix-email" className="text-sm font-bold text-ink">E-mail para identificar sua compra</label>
              <input
                id="pix-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={pixEmail}
                onChange={(event) => {
                  setPixEmail(event.target.value);
                  setPixEmailStatus("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void generatePix();
                }}
                placeholder="seu@email.com"
                className="mt-2 w-full rounded-xl border border-border bg-white px-4 py-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
              <button
                type="button"
                disabled={pixProcessing}
                onClick={() => void generatePix()}
                className="mt-3 w-full rounded-xl bg-primary px-5 py-3.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pixProcessing ? "Gerando Pix..." : "Gerar Pix e pagar agora"}
              </button>
              {pixEmailStatus && <p className="mt-2 text-xs font-medium text-primary">{pixEmailStatus}</p>}
            </div>
          )}

          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-border bg-white p-4 sm:mt-5">
            <CreditCard className="h-6 w-6 shrink-0 text-primary" />
            <div>
              <p className="font-semibold text-ink">
                {offer.installmentCount > 1 ? `${offer.installmentCount}x ${formatBRL(offer.installmentCents)}` : formatBRL(offer.totalCents)}
              </p>
              <p className="text-sm text-muted-foreground">
                Total {formatBRL(offer.totalCents)} · {offer.lifetimeAccess ? "acesso por tempo indeterminado" : `${offer.accessDays} dias de acesso`}
              </p>
            </div>
          </div>

          <div className="mt-5 rounded-2xl border border-border bg-white p-3 shadow-sm sm:mt-6 sm:p-5">
            {loading && !error && (
              <div className="flex min-h-24 items-center justify-center gap-3 text-sm text-muted-foreground sm:min-h-32">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                Carregando pagamento seguro...
              </div>
            )}
            <div id="paymentBrick_container" />
          </div>
            </>
          )}

          {processing && (
            <div className="mt-4 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Processando pagamento...
            </div>
          )}

          {error && (
            <div className="mt-5 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
              {error}
            </div>
          )}

          {success && (
            <div className="mt-5 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm text-foreground">
              <div className="flex gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span>{success}</span>
              </div>
            </div>
          )}

          {pix && (
            <div className="mt-5 rounded-[1.5rem] border-2 border-primary/20 bg-white p-5 shadow-[0_18px_50px_-24px_rgba(15,118,110,0.45)] sm:p-7">
              <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Pagamento via Pix</p>
                  <h2 className="mt-1 text-xl font-bold text-ink sm:text-2xl">Seu Pix está pronto</h2>
                </div>
                <div className="rounded-full bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary">Seguro</div>
              </div>

              <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(220px,280px)_1fr] lg:items-center">
                <div className="text-center">
                  <div className="mx-auto w-fit rounded-2xl border border-border bg-white p-3 shadow-sm">
                    {pix.qrCodeBase64 ? (
                      <img
                        className="h-56 w-56"
                        src={`data:image/png;base64,${pix.qrCodeBase64}`}
                        alt="QR Code Pix para pagamento"
                      />
                    ) : (
                      <div className="flex h-56 w-56 items-center justify-center rounded-xl bg-slate-50 p-5 text-center text-sm font-semibold text-muted-foreground">
                        O QR Code foi gerado. Use o Pix Copia e Cola ao lado.
                      </div>
                    )}
                  </div>
                  <p className="mt-3 text-sm font-semibold text-ink">Aponte a câmera do seu banco</p>
                  <p className="mt-1 text-xs text-muted-foreground">O pagamento é processado pelo Mercado Pago.</p>
                </div>

                <div>
                  <p className="text-sm font-bold text-ink">Ou copie o código Pix</p>
                  {pix.qrCode ? (
                    <>
                      <textarea
                        readOnly
                        value={pix.qrCode}
                        aria-label="Código Pix Copia e Cola"
                        onFocus={(event) => event.currentTarget.select()}
                        className="mt-2 block min-h-24 w-full resize-none select-text rounded-xl border border-border bg-slate-50 p-3 text-xs leading-5 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                      />
                      <button
                        type="button"
                        className="relative z-20 mt-3 block w-full cursor-pointer rounded-xl bg-primary px-5 py-3.5 text-sm font-bold text-primary-foreground shadow-sm transition hover:opacity-95 active:scale-[0.99]"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={async (event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          const code = pix.qrCode!;
                          try {
                            await navigator.clipboard.writeText(code);
                            setPixEmailStatus("Código Pix copiado! Agora é só colar no aplicativo do seu banco.");
                          } catch {
                            const textarea = document.createElement("textarea");
                            textarea.value = code;
                            textarea.style.position = "fixed";
                            textarea.style.left = "0";
                            textarea.style.top = "0";
                            textarea.style.width = "1px";
                            textarea.style.height = "1px";
                            textarea.style.opacity = "0.01";
                            textarea.setAttribute("readonly", "");
                            document.body.appendChild(textarea);
                            textarea.focus();
                            textarea.select();
                            let copied = false;
                            try {
                              copied = document.execCommand("copy");
                            } catch {
                              copied = false;
                            }
                            textarea.remove();
                            setPixEmailStatus(
                              copied
                                ? "Código Pix copiado! Agora é só colar no aplicativo do seu banco."
                                : "Não foi possível copiar automaticamente. Toque no código acima, selecione tudo e copie.",
                            );
                          }
                        }}
                      >
                        Copiar código Pix
                      </button>
                    </>
                  ) : (
                    <div className="mt-2 rounded-xl border border-border bg-slate-50 p-3 text-xs text-muted-foreground">
                      Código Pix indisponível. Use o QR Code para pagar.
                    </div>
                  )}

                  <div className="mt-5 rounded-xl border border-primary/15 bg-primary/[0.035] p-4">
                    <p className="text-sm font-bold text-ink">E-mail da compra</p>
                    <p className="mt-1 break-all text-sm text-muted-foreground">{pixEmail}</p>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      O Pix já está disponível. Pague agora pelo QR Code ou Copia e Cola.
                    </p>
                  </div>

                  {pix.ticketUrl && (
                    <a
                      className="mt-4 block text-center text-sm font-semibold text-primary underline underline-offset-2"
                      href={pix.ticketUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Ver instruções do Pix
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="mt-5 rounded-2xl border border-border bg-secondary/50 p-4 text-xs leading-5 sm:mt-7 sm:text-sm">
            <div className="flex gap-3">
              <ShieldCheck className="h-5 w-5 shrink-0 text-primary" />
              <p className="text-muted-foreground">
                Os dados sensíveis do cartão são tratados pelo Mercado Pago. A NeuroSpectro não armazena número de cartão, CVV ou validade.
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
