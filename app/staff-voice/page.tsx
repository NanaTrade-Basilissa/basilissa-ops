import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { ensureDefaultStaffVoiceSurvey } from "@/lib/modules/staff-voice/server";
import { STAFF_VOICE_ROLES } from "@/lib/modules/staff-voice/constants";
import { StaffVoiceForm } from "@/components/staff-voice/staff-voice-form";

export const metadata: Metadata = {
  title: "Basilissa Staff Voice — Anonymous Employee Feedback",
  description:
    "At Basilissa, our people come first. Share honest, 100% anonymous feedback directly with leadership.",
};

export const dynamic = "force-dynamic";

export default async function StaffVoicePublicPage() {
  const defaultSurvey = await ensureDefaultStaffVoiceSurvey();

  const survey =
    (await prisma.employeeFeedbackSurvey.findFirst({
      where: { status: "PUBLISHED" },
      orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    })) ?? defaultSurvey;

  const [branches, questions, jobTitleRows] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, NOT: { slug: "app-review-demo" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.employeeFeedbackQuestion.findMany({
      where: { surveyId: survey.id, isActive: true },
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        text: true,
        shortLabel: true,
        type: true,
        isRequired: true,
        order: true,
      },
    }),
    prisma.employee.findMany({
      where: { status: "ACTIVE", jobTitle: { not: null } },
      distinct: ["jobTitle"],
      select: { jobTitle: true },
      orderBy: { jobTitle: "asc" },
    }),
  ]);

  const dbRoles = jobTitleRows
    .map((r) => r.jobTitle?.trim())
    .filter((t): t is string => Boolean(t));

  const roles =
    dbRoles.length > 0
      ? [...Array.from(new Set(dbRoles)).filter((r) => r.toLowerCase() !== "other"), "Other"]
      : [...STAFF_VOICE_ROLES];

  return (
    <div className="min-h-screen bg-muted/30">
      <div className="w-full bg-emerald-700 text-white px-4 py-2.5">
        <div className="mx-auto max-w-4xl flex items-center justify-center gap-2 text-center text-xs sm:text-sm font-medium">
          <ShieldCheck className="size-4 shrink-0" />
          <span>
            <strong>100% Anonymous.</strong> Your name is not required, and no one at your branch
            will see your answers.
          </span>
        </div>
      </div>

      <main className="py-8 px-4">
        <div className="mx-auto max-w-2xl space-y-5">
          <header className="rounded-lg border border-border bg-card overflow-hidden shadow-sm">
            <div className="h-2 w-full bg-primary" />
            <div className="p-6 space-y-2">
              <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
                {survey.title}
              </h1>
              {survey.description && (
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {survey.description}
                </p>
              )}
            </div>
          </header>

          {survey.status !== "PUBLISHED" ? (
            <div className="rounded-lg border border-border bg-card p-8 text-center shadow-sm space-y-2">
              <h2 className="text-base font-semibold text-foreground">This survey is closed</h2>
              <p className="text-xs text-muted-foreground">
                Thank you for your interest. This feedback form is not currently accepting responses.
              </p>
            </div>
          ) : (
            <StaffVoiceForm
              surveyId={survey.id}
              branches={branches}
              roles={roles}
              questions={questions}
            />
          )}
        </div>
      </main>
    </div>
  );
}
