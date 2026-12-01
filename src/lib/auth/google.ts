import { supabase } from "@/lib/supabase";

/**
 * Continua com Google sem perder a sessão anônima que contém a avaliação
 * e a compra. Para usuários sem sessão, inicia um login OAuth normal.
 *
 * O projeto Supabase precisa ter Google habilitado e o vínculo manual de
 * identidades ativado para converter sessões anônimas em contas permanentes.
 */
export async function continueWithGoogle(redirectTo: string): Promise<"redirecting" | "already-linked"> {
  if (!supabase) throw new Error("O serviço de autenticação não está configurado.");

  const { data, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  const user = data.session?.user;
  const googleAlreadyLinked = user?.identities?.some((identity) => identity.provider === "google");

  if (googleAlreadyLinked) return "already-linked";

  const options = { redirectTo };
  const result = user
    ? await supabase.auth.linkIdentity({ provider: "google", options })
    : await supabase.auth.signInWithOAuth({ provider: "google", options });

  if (result.error) throw result.error;
  return "redirecting";
}

/**
 * Do not silently switch an anonymous checkout session to an existing
 * Google account: Supabase cannot link an identity that already belongs
 * to a different user. A secure order/session-claim flow is required.
 */
export function getGoogleAuthErrorMessage(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";

  if (code === "identity_already_exists") {
    return "Esta conta Google já está vinculada a outro cadastro. Sua avaliação e compra continuam nesta sessão. Não saia dela; será necessário recuperar o acesso sem separar seus dados.";
  }

  return "Não foi possível continuar com o Google. Verifique se o provedor está habilitado e tente novamente.";
}
