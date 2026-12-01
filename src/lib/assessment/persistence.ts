import { supabase } from "@/lib/supabase";
import type { Dimension, Question } from "@/lib/assessment/questions";
import { generateAssessmentAnalysis } from "@/lib/assessment/analysis";

export async function persistCompletedAssessment(args: {
  session: { answers: Record<string, number>; startedAt: string; finishedAt?: string; persistenceId: string };
  assessmentId: string;
  assessmentVersion: string;
  questions: Question[];
  scores: Array<{ dimension: Dimension; raw: number; max: number; answered: number; total: number }>;
  isAdminTest?: boolean;
}) {
  if (!supabase || !args.session.finishedAt) return null;

  let { data: auth } = await supabase.auth.getUser();

  if (!auth.user) {
    const anonymous = await supabase.auth.signInAnonymously();
    if (anonymous.error || !anonymous.data.user) {
      throw anonymous.error ?? new Error("Não foi possível iniciar sua sessão.");
    }
    auth = { user: anonymous.data.user };
  }

  const user = auth.user;

  const { data: testSession, error: sessionError } = await supabase
    .from("sessoes_teste")
    .upsert(
      {
        id: args.session.persistenceId,
        user_id: user.id,
        assessment_id: args.assessmentId,
        assessment_version: args.assessmentVersion,
        started_at: args.session.startedAt,
        finished_at: args.session.finishedAt,
        status: "completed",
        is_admin_test: args.isAdminTest ?? false,
      },
      { onConflict: "id" },
    )
    .select("id")
    .single();

  if (sessionError || !testSession) {
    throw sessionError ?? new Error("Não foi possível salvar a sessão.");
  }

  const responseRows = args.questions
    .filter((q) => args.session.answers[q.question_id] !== undefined)
    .map((q) => ({
      sessao_id: testSession.id,
      question_id: q.question_id,
      value: args.session.answers[q.question_id],
    }));

  if (responseRows.length === 0) {
    throw new Error("A avaliação não contém respostas para salvar.");
  }

  const { error: answersError } = await supabase
    .from("respostas")
    .upsert(responseRows, { onConflict: "sessao_id,question_id" });
  if (answersError) throw answersError;

  const totalRaw = args.scores.reduce((sum, item) => sum + item.raw, 0);
  const maxRaw = args.scores.reduce((sum, item) => sum + item.max, 0);

  const analysis = generateAssessmentAnalysis({
    answers: args.session.answers,
    questions: args.questions,
    scores: args.scores,
  });

  const { error: resultError } = await supabase.from("resultados").upsert({
    sessao_id: testSession.id,
    user_id: user.id,
    total_raw: totalRaw,
    max_raw: maxRaw,
    analysis,
    is_admin_test: args.isAdminTest ?? false,
    scores: args.scores.map((item) => ({
      id: item.dimension.id,
      label: item.dimension.label,
      raw: item.raw,
      max: item.max,
      answered: item.answered,
      total: item.total,
    })),
  }, { onConflict: "sessao_id" });

  if (resultError) throw resultError;
  return testSession.id as string;
}
