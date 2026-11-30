import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getStaffVoiceAccess } from "@/lib/modules/staff-voice/server";
import { recordAudit } from "@/lib/platform/audit";

const UpdateViewersSchema = z.object({
  userIds: z.array(z.string().min(1)),
});

export async function POST(request: NextRequest) {
  const actor = await requirePermission("admin:access");
  const access = await getStaffVoiceAccess(actor);

  if (!access.canManageViewers) {
    return NextResponse.json(
      { ok: false, error: "You do not have permission to manage Staff Voice viewers." },
      { status: 403 },
    );
  }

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

  const uniqueUserIds = Array.from(new Set(parsed.data.userIds));

  await prisma.$transaction(async (tx) => {
    await tx.employeeFeedbackViewer.deleteMany({});
    if (uniqueUserIds.length > 0) {
      await tx.employeeFeedbackViewer.createMany({
        data: uniqueUserIds.map((userId) => ({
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
        entityId: "allowlist",
        metadata: { viewerUserIds: uniqueUserIds },
      },
      tx,
    );
  });

  return NextResponse.json({ ok: true, viewerUserIds: uniqueUserIds });
}
