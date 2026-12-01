import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, MailCheck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { continueWithGoogle, getGoogleAuthErrorMessage } from "@/lib/auth/google";

export const Route = createFileRoute("/pos-compra")({
  head: () => ({ meta: [{ name: "robots", content: "noindex,nofollow,noarchive" }] }), component: PostPurchasePage });

function PostPurchasePage() {
  const navigate = useNavigate();
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleMessage, setGoogleMessage] = useState("");

  useEffect(() => {
    if (!supabase) return;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (!user || user.is_anonymous || !user.identities?.some((identity) => identity.provider === "google")) {
        return;
      }

      const { data: access, error: accessError } = await supabase.rpc("has_paid_access");
      if (accessError) {
        setGoogleMessage("Sua conta Google foi conectada, mas ainda não foi possível confirmar o acesso. Atualize esta página em instantes.");
        return;
      }
      if (access) {
        setGoogleConnected(true);
      } else {
        setGoogleMessage("Sua conta Google está conectada. O acesso será liberado assim que o pagamento for confirmado.");
      }
    })();
  }, []);

  async function handleGoogleSignIn() {
    if (!supabase) return;
    setGoogleLoading(true);
    setGoogleMessage("");
    try {
      const result = await continueWithGoogle(`${window.location.origin}/pos-compra`);
      if (result === "already-linked") {
        const { data: access } = await supabase.rpc("has_paid_access");
        if (access) await navigate({ to: "/dashboard", replace: true });
        else setGoogleMessage("Sua conta Google já está conectada. O acesso será liberado após a confirmação do pagamento.");
      }
    } catch (error) {
      console.error("POST_PURCHASE_GOOGLE_AUTH_FAILED", error);
      setGoogleMessage(getGoogleAuthErrorMessage(error));
    } finally {
      setGoogleLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-background px-5 py-10">
      <div className="mx-auto flex min-h-[80vh] max-w-xl items-center justify-center">
        <section className="w-full rounded-[2rem] border border-border bg-card p-6 shadow-soft sm:p-9">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <CheckCircle2 className="h-7 w-7" />
          </div>

          <p className="mt-6 text-xs font-semibold uppercase tracking-[0.25em] text-primary">
            Pagamento aprovado
          </p>

          <h1 className="mt-3 font-display text-3xl font-semibold text-ink sm:text-4xl">
            Seu acesso está sendo preparado.
          </h1>

          <p className="mt-4 leading-7 text-muted-foreground">
            Seu pagamento foi confirmado. Conecte sua conta Google para transformar
            esta sessão em uma conta permanente e manter sua avaliação e compra vinculadas.
          </p>

          <div className="mt-7 rounded-3xl border border-primary/15 bg-primary/5 p-5">
            <div className="flex items-start gap-3">
              <MailCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <h2 className="font-semibold text-ink">Sua avaliação e compra ficam preservadas</h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Ao continuar com Google neste mesmo navegador, vinculamos a identidade à sessão
                  usada na avaliação e no pagamento, sem criar uma conta separada.
                </p>
              </div>
            </div>
          </div>

          {googleConnected ? (
            <Link
              to="/dashboard"
              className="mt-6 flex w-full items-center justify-center rounded-full bg-primary px-7 py-4 font-semibold text-primary-foreground shadow-soft transition hover:opacity-90"
            >
              Ir para minha área
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={googleLoading}
              className="mt-6 flex w-full items-center justify-center gap-3 rounded-full bg-white px-7 py-4 font-semibold text-ink shadow-soft ring-1 ring-border transition hover:bg-secondary disabled:opacity-60"
            >
              <span aria-hidden="true" className="text-lg font-bold">G</span>
              {googleLoading ? "Conectando..." : "Continuar com Google"}
            </button>
          )}
          {googleMessage && <p role="alert" className="mt-3 text-center text-sm text-destructive">{googleMessage}</p>}

          <p className="mt-4 text-center text-xs leading-5 text-muted-foreground">
            Use o mesmo navegador em que realizou a avaliação e a compra para preservar o vínculo automático.
          </p>

          <Link
            to="/login"
            className="mt-5 flex w-full items-center justify-center rounded-full border border-border px-7 py-3 font-semibold text-muted-foreground transition hover:bg-secondary"
          >
            Outras formas de acesso
          </Link>

          <Link
            to="/"
            className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar para a NeuroSpectro
          </Link>
        </section>
      </div>
    </main>
  );
}
