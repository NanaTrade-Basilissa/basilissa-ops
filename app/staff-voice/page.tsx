import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { ensureStaffVoiceQuestionsSeeded } from "@/lib/modules/staff-voice/server";
import { STAFF_VOICE_ROLES } from "@/lib/modules/staff-voice/constants";
import { StaffVoiceForm } from "@/components/staff-voice/staff-voice-form";

export const metadata: Metadata = {
  title: "Basilissa Staff Voice — Anonymous Employee Feedback",
  description:
    "At Basilissa, our people come first. Share honest, 100% anonymous feedback directly with leadership.",
};

export const dynamic = "force-dynamic";

export default async function StaffVoicePublicPage() {
  await ensureStaffVoiceQuestionsSeeded();

  const [branches, questions, jobTitleRows] = await Promise.all([
    prisma.branch.findMany({
      where: { isActive: true, NOT: { slug: "app-review-demo" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.employeeFeedbackQuestion.findMany({
      where: { isActive: true },
      orderBy: { order: "asc" },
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
      {/* Full-width top confidentiality banner */}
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
                Basilissa Staff Voice
              </h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                At Basilissa, our people come first. We want to hear honestly how things are going
                for you. This form is anonymous. Your name is not required, and no one at your branch
                will see your answers.
              </p>
            </div>
          </header>

          <StaffVoiceForm branches={branches} roles={roles} questions={questions} />
        </div>
      </main>
    </div>
  );
}
