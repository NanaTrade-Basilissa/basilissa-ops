import type { Metadata } from "next";
import { Clock, FileText, FileVideo, Lock, RotateCcw } from "lucide-react";
import { loadForTaking } from "@/lib/modules/assessments/server";
import {
  advanceQuestionAction,
  declareIdentityAction,
  recordIntegrityEventAction,
  saveAnswerAction,
  submitAssessmentAction,
} from "@/lib/modules/assessments/actions";
import { AssessmentRunner } from "@/components/assessment/assessment-runner";
import { IdentityDeclaration } from "@/components/assessment/identity-declaration";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Logo } from "@/components/brand/logo";

export const metadata: Metadata = {
  title: "Assessment",
  // A link that lands in a search index is a link anybody can sit.
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

function formatAccraTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Accra",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatRemaining(iso: string): string {
  const diffMs = Math.max(0, new Date(iso).getTime() - Date.now());
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export default async function TakeAssessmentPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const decodedToken = decodeURIComponent(token);
  const outcome = await loadForTaking(decodedToken);

  if (!outcome.ok) {
    const gate = outcome.gateInfo;

    if (outcome.reason === "LOCKED_MAX_ATTEMPTS") {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-secondary/40 px-4 py-8">
          <div className="mb-8">
            <Logo size="lg" />
          </div>
          <Card className="w-full max-w-md border-destructive/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl text-destructive">
                <Lock className="size-5 shrink-0" />
                Supervisor reset required
              </CardTitle>
              <CardDescription>{outcome.message}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              {gate && (
                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <p className="font-medium text-foreground">{gate.courseTitle}</p>
                  <p className="mt-1 text-xs">
                    Failed attempts used: {gate.attemptsCount} of {gate.maxAttempts}
                  </p>
                </div>
              )}
              <p>
                Contact your branch supervisor or HR to review the training materials with you and
                reset your quiz attempts.
              </p>
            </CardContent>
          </Card>
        </main>
      );
    }

    if (outcome.reason === "COOLDOWN_ACTIVE") {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-secondary/40 px-4 py-8">
          <div className="mb-8">
            <Logo size="lg" />
          </div>
          <Card className="w-full max-w-md border-amber-500/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <Clock className="size-5 shrink-0 text-amber-600" />
                Retry cooldown active
              </CardTitle>
              <CardDescription>{outcome.message}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              {gate?.nextAllowedAt && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
                  <p className="text-xs uppercase tracking-wide text-amber-700">Next retry available</p>
                  <p className="mt-1 text-base font-semibold text-foreground">
                    {formatAccraTime(gate.nextAllowedAt)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    About {formatRemaining(gate.nextAllowedAt)} remaining · Attempt{" "}
                    {gate.attemptsCount} of {gate.maxAttempts} used
                  </p>
                </div>
              )}
              <p>
                Use this time to re-open the course PDF and video materials in the Training Hub so
                you are ready for your next attempt.
              </p>
            </CardContent>
          </Card>
        </main>
      );
    }

    if (outcome.reason === "MATERIALS_REVIEW_REQUIRED") {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-secondary/40 px-4 py-8">
          <div className="mb-8">
            <Logo size="lg" />
          </div>
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-xl">
                <RotateCcw className="size-5 shrink-0 text-primary" />
                Review materials before retrying
              </CardTitle>
              <CardDescription>{outcome.message}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">
              {gate?.pendingMaterials && gate.pendingMaterials.length > 0 && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-foreground">
                    Required to re-open
                  </p>
                  <ul className="space-y-1.5">
                    {gate.pendingMaterials.map((m) => (
                      <li key={m.id} className="flex items-center gap-2 text-foreground">
                        {m.type === "VIDEO" ? (
                          <FileVideo className="size-4 shrink-0 text-blue-600" />
                        ) : (
                          <FileText className="size-4 shrink-0 text-red-600" />
                        )}
                        <span className="text-sm">{m.title}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p>
                Close this quiz view, open each item above in the Training Hub, and then tap{" "}
                <span className="font-medium text-foreground">Take Quiz</span> again.
              </p>
            </CardContent>
          </Card>
        </main>
      );
    }

    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-secondary/40 px-4">
        <div className="mb-8">
          <Logo size="lg" />
        </div>
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-xl">
              {outcome.reason === "ALREADY_SUBMITTED" ? "Already completed" : "This link cannot be used"}
            </CardTitle>
            <CardDescription>{outcome.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {outcome.reason === "ALREADY_SUBMITTED"
                ? "Your answers were recorded. There is nothing else to do."
                : "If you think this is a mistake, ask whoever sent it to you for a new link"}
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  const { view } = outcome;

  return (
    <main className="min-h-screen bg-secondary/40 px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <Logo />

        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">
            {view.assessmentTitle}
          </h1>
          {view.assessmentDescription && (
            <p className="mt-1 text-sm text-muted-foreground">{view.assessmentDescription}</p>
          )}
        </div>

        {/*
          Identity first, and it gates the questions. The token already says who
          this is — this is a declaration, recorded and compared. Asking after
          the answers were given would make it feel like a formality.
        */}
        {view.declaredName === null ? (
          <IdentityDeclaration
            action={declareIdentityAction.bind(null, decodedToken)}
            nameMode={view.identity.nameMode}
            emailMode={view.identity.emailMode}
            personal={!view.isPublic}
          />
        ) : (
          <AssessmentRunner
            token={decodedToken}
            sections={view.sections}
            declaredName={view.declaredName}
            examConfig={view.examConfig}
            saveAction={saveAnswerAction.bind(null, decodedToken)}
            submitAction={submitAssessmentAction.bind(null, decodedToken)}
            advanceAction={advanceQuestionAction.bind(null, decodedToken)}
            recordIntegrityAction={recordIntegrityEventAction.bind(null, decodedToken)}
          />
        )}
      </div>
    </main>
  );
}
