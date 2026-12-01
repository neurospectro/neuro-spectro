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
