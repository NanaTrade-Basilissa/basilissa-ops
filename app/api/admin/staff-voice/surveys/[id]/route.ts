import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getSurveyAccess } from "@/lib/modules/staff-voice/server";
import { recordAudit } from "@/lib/platform/audit";

const UpdateSurveySchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["DRAFT", "PUBLISHED", "CLOSED"]).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const actor = await requirePermission("admin:access");
  const access = await getSurveyAccess(actor, id);
  if (!access.canManage) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const parsed = UpdateSurveySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid update payload." }, { status: 400 });
  }

  const { title, description, status } = parsed.data;
  const now = new Date();

  const updated = await prisma.employeeFeedbackSurvey.update({
    where: { id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description: description?.trim() || null } : {}),
      ...(status !== undefined
        ? {
            status,
            ...(status === "PUBLISHED" ? { publishedAt: now, closedAt: null } : {}),
            ...(status === "CLOSED" ? { closedAt: now } : {}),
          }
        : {}),
    },
  });

  await recordAudit({
    actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
    action: "staff_voice.survey_updated",
    entityType: "EmployeeFeedbackSurvey",
    entityId: updated.id,
    metadata: { title: updated.title, status: updated.status },
  });

  return NextResponse.json({ ok: true, survey: updated });
}
