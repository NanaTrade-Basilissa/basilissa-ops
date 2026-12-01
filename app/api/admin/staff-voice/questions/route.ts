import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getSurveyAccess } from "@/lib/modules/staff-voice/server";
import { recordAudit } from "@/lib/platform/audit";

const CreateQuestionSchema = z.object({
  surveyId: z.string().min(1),
  text: z.string().trim().min(3).max(500),
  shortLabel: z.string().trim().max(60).optional().nullable(),
  type: z.enum(["RATING", "TEXT"]).default("RATING"),
  isRequired: z.boolean().default(true),
});

const UpdateQuestionSchema = z.object({
  id: z.string().min(1),
  text: z.string().trim().min(3).max(500).optional(),
  shortLabel: z.string().trim().max(60).optional().nullable(),
  type: z.enum(["RATING", "TEXT"]).optional(),
  isRequired: z.boolean().optional(),
  isActive: z.boolean().optional(),
  move: z.enum(["up", "down"]).optional(),
});

export async function POST(request: NextRequest) {
  const actor = await requirePermission("admin:access");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const parsed = CreateQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Please enter a valid question prompt." },
      { status: 400 },
    );
  }

  const access = await getSurveyAccess(actor, parsed.data.surveyId);
  if (!access.canManage) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const maxOrder = await prisma.employeeFeedbackQuestion.aggregate({
    where: { surveyId: parsed.data.surveyId },
    _max: { order: true },
  });
  const nextOrder = (maxOrder._max.order ?? 0) + 1;

  const created = await prisma.employeeFeedbackQuestion.create({
    data: {
      surveyId: parsed.data.surveyId,
      text: parsed.data.text,
      shortLabel: parsed.data.shortLabel?.trim() || null,
      type: parsed.data.type,
      isRequired: parsed.data.isRequired,
      isActive: true,
      order: nextOrder,
    },
  });

  await recordAudit({
    actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
    action: "staff_voice.question_created",
    entityType: "EmployeeFeedbackQuestion",
    entityId: created.id,
    metadata: { surveyId: created.surveyId, text: created.text, type: created.type },
  });

  return NextResponse.json({ ok: true, question: created });
}

export async function PATCH(request: NextRequest) {
  const actor = await requirePermission("admin:access");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const parsed = UpdateQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid update payload." }, { status: 400 });
  }

  const { id, move, text, shortLabel, type, isRequired, isActive } = parsed.data;
  const existing = await prisma.employeeFeedbackQuestion.findUnique({
    where: { id },
    select: { id: true, surveyId: true },
  });
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Question not found." }, { status: 404 });
  }

  const access = await getSurveyAccess(actor, existing.surveyId);
  if (!access.canManage) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  if (move) {
    const all = await prisma.employeeFeedbackQuestion.findMany({
      where: { surveyId: existing.surveyId },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: { id: true, order: true },
    });
    const idx = all.findIndex((q) => q.id === id);
    const swapIdx = move === "up" ? idx - 1 : idx + 1;
    if (idx >= 0 && swapIdx >= 0 && swapIdx < all.length) {
      const current = all[idx];
      const target = all[swapIdx];
      await prisma.$transaction([
        prisma.employeeFeedbackQuestion.update({
          where: { id: current.id },
          data: { order: target.order },
        }),
        prisma.employeeFeedbackQuestion.update({
          where: { id: target.id },
          data: { order: current.order },
        }),
      ]);
    }
    return NextResponse.json({ ok: true });
  }

  const updated = await prisma.employeeFeedbackQuestion.update({
    where: { id },
    data: {
      ...(text !== undefined ? { text } : {}),
      ...(shortLabel !== undefined ? { shortLabel: shortLabel?.trim() || null } : {}),
      ...(type !== undefined ? { type } : {}),
      ...(isRequired !== undefined ? { isRequired } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
    },
  });

  await recordAudit({
    actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
    action: "staff_voice.question_updated",
    entityType: "EmployeeFeedbackQuestion",
    entityId: updated.id,
    metadata: { surveyId: updated.surveyId, text: updated.text, isActive: updated.isActive },
  });

  return NextResponse.json({ ok: true, question: updated });
}

export async function DELETE(request: NextRequest) {
  const actor = await requirePermission("admin:access");

  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ ok: false, error: "Question id is required." }, { status: 400 });
  }

  const existing = await prisma.employeeFeedbackQuestion.findUnique({
    where: { id },
    select: { id: true, surveyId: true },
  });
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Question not found." }, { status: 404 });
  }

  const access = await getSurveyAccess(actor, existing.surveyId);
  if (!access.canManage) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const answerCount = await prisma.employeeFeedbackAnswer.count({
    where: { questionId: id },
  });

  if (answerCount > 0) {
    await prisma.employeeFeedbackQuestion.update({
      where: { id },
      data: { isActive: false },
    });
  } else {
    await prisma.employeeFeedbackQuestion.delete({
      where: { id },
    });
  }

  await recordAudit({
    actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
    action: answerCount > 0 ? "staff_voice.question_archived" : "staff_voice.question_deleted",
    entityType: "EmployeeFeedbackQuestion",
    entityId: id,
    metadata: { surveyId: existing.surveyId, answerCount },
  });

  return NextResponse.json({ ok: true, archived: answerCount > 0 });
}
