import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";

const SubmitSchema = z.object({
  surveyId: z.string().min(1),
  submissionToken: z.string().min(8).max(128),
  branchId: z.string().min(1),
  staffRole: z.string().trim().min(1).max(120),
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        score: z.number().int().min(1).max(5).nullable().optional(),
        textResponse: z.string().max(4000).nullable().optional(),
      }),
    )
    .min(1),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = SubmitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Please complete all required fields." },
      { status: 400 },
    );
  }

  const { surveyId, submissionToken, branchId, staffRole, answers } = parsed.data;

  // Idempotency check
  const existing = await prisma.employeeFeedbackSubmission.findUnique({
    where: { submissionToken },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json({ ok: true, id: existing.id, duplicate: true });
  }

  // Validate survey is PUBLISHED, branch is active, and load this survey's active questions
  const [survey, branch, activeQuestions] = await Promise.all([
    prisma.employeeFeedbackSurvey.findUnique({
      where: { id: surveyId },
      select: { id: true, status: true },
    }),
    prisma.branch.findFirst({ where: { id: branchId, isActive: true }, select: { id: true } }),
    prisma.employeeFeedbackQuestion.findMany({
      where: { surveyId, isActive: true },
      select: { id: true, type: true, isRequired: true },
    }),
  ]);

  if (!survey || survey.status !== "PUBLISHED") {
    return NextResponse.json(
      { ok: false, error: "This feedback survey is no longer accepting responses." },
      { status: 400 },
    );
  }

  if (!branch) {
    return NextResponse.json({ ok: false, error: "Selected branch was not found." }, { status: 400 });
  }

  const questionMap = new Map(activeQuestions.map((q) => [q.id, q]));
  const answerMap = new Map(answers.map((a) => [a.questionId, a]));

  for (const q of activeQuestions) {
    if (!q.isRequired) continue;
    const ans = answerMap.get(q.id);
    if (q.type === "RATING" && (ans?.score == null || ans.score < 1 || ans.score > 5)) {
      return NextResponse.json(
        { ok: false, error: "Please rate all required questions (1 to 5)." },
        { status: 400 },
      );
    }
    if (q.type === "TEXT" && !ans?.textResponse?.trim()) {
      return NextResponse.json(
        { ok: false, error: "Please complete all required written questions." },
        { status: 400 },
      );
    }
  }

  const validAnswers: Array<{
    questionId: string;
    score: number | null;
    textResponse: string | null;
  }> = [];
  const ratingScores: number[] = [];

  for (const ans of answers) {
    const q = questionMap.get(ans.questionId);
    if (!q) continue;
    if (q.type === "RATING") {
      if (ans.score != null && ans.score >= 1 && ans.score <= 5) {
        validAnswers.push({ questionId: q.id, score: ans.score, textResponse: null });
        ratingScores.push(ans.score);
      }
    } else {
      const cleaned = ans.textResponse?.trim() || null;
      if (cleaned) {
        validAnswers.push({ questionId: q.id, score: null, textResponse: cleaned });
      }
    }
  }

  const overallScore =
    ratingScores.length > 0
      ? Number((ratingScores.reduce((sum, s) => sum + s, 0) / ratingScores.length).toFixed(2))
      : 0;

  const created = await prisma.employeeFeedbackSubmission.create({
    data: {
      surveyId: survey.id,
      submissionToken,
      branchId: branch.id,
      staffRole,
      overallScore,
      answers: {
        create: validAnswers,
      },
    },
    select: { id: true },
  });

  return NextResponse.json({ ok: true, id: created.id });
}
