import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  canAccessStaffVoiceSection,
  isSuperAdmin,
  slugifySurveyTitle,
} from "@/lib/modules/staff-voice/server";
import { recordAudit } from "@/lib/platform/audit";

const CreateSurveySchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().nullable(),
  publishImmediately: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const actor = await requirePermission("admin:access");
  const canAccess = await canAccessStaffVoiceSection(actor);
  if (!canAccess) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const parsed = CreateSurveySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Please enter a valid survey title." }, { status: 400 });
  }

  const baseSlug = slugifySurveyTitle(parsed.data.title);
  let slug = baseSlug;
  let suffix = 2;
  while (await prisma.employeeFeedbackSurvey.findUnique({ where: { slug }, select: { id: true } })) {
    slug = `${baseSlug}-${suffix++}`;
  }

  const status = parsed.data.publishImmediately ? "PUBLISHED" : "DRAFT";

  const created = await prisma.$transaction(async (tx) => {
    const survey = await tx.employeeFeedbackSurvey.create({
      data: {
        slug,
        title: parsed.data.title,
        description:
          parsed.data.description?.trim() ||
          "This form is 100% anonymous. Your name is not required, and no one at your branch will see your answers.",
        status,
        createdBy: actor.userId,
        publishedAt: status === "PUBLISHED" ? new Date() : null,
      },
    });

    // If created by a non-super-admin authorized user, automatically add them as a viewer
    if (!isSuperAdmin(actor)) {
      await tx.employeeFeedbackViewer.create({
        data: { surveyId: survey.id, userId: actor.userId, addedBy: actor.userId },
      });
    }

    await recordAudit(
      {
        actor: { userId: actor.userId, email: actor.email, role: "ADMIN" },
        action: "staff_voice.survey_created",
        entityType: "EmployeeFeedbackSurvey",
        entityId: survey.id,
        metadata: { title: survey.title, slug: survey.slug, status: survey.status },
      },
      tx,
    );

    return survey;
  });

  return NextResponse.json({ ok: true, survey: created });
}
