import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getSurveyAccess } from "@/lib/modules/staff-voice/server";
import { recordAudit } from "@/lib/platform/audit";

const UpdateViewersSchema = z.object({
  surveyId: z.string().min(1),
  userIds: z.array(z.string().min(1)),
});

export async function POST(request: NextRequest) {
  const actor = await requirePermission("admin:access");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = UpdateViewersSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Invalid viewer selection." }, { status: 400 });
  }

  const { surveyId, userIds } = parsed.data;
  const access = await getSurveyAccess(actor, surveyId);
  if (!access.canManage) {
    return NextResponse.json(
      { ok: false, error: "You do not have permission to manage viewers for this survey." },
      { status: 403 },
    );
  }

  const uniqueUserIds = Array.from(new Set(userIds));

  await prisma.$transaction(async (tx) => {
    await tx.employeeFeedbackViewer.deleteMany({ where: { surveyId } });
    if (uniqueUserIds.length > 0) {
      await tx.employeeFeedbackViewer.createMany({
        data: uniqueUserIds.map((userId) => ({
          surveyId,
          userId,
          addedBy: actor.userId,
        })),
      });
    }

    await recordAudit(
      {
        actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
        action: "staff_voice.viewers_updated",
        entityType: "EmployeeFeedbackViewer",
        entityId: surveyId,
        metadata: { surveyId, viewerUserIds: uniqueUserIds },
      },
      tx,
    );
  });

  return NextResponse.json({ ok: true, viewerUserIds: uniqueUserIds });
}
