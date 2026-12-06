import type { Metadata } from "next";
import { CheckCircle2 } from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { hashInvitationToken } from "@/lib/modules/assessments/server";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Logo } from "@/components/brand/logo";

export const metadata: Metadata = {
  title: "Thank you",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function AssessmentDonePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  /*
    Read directly rather than through loadForTaking, which refuses a submitted
    attempt — correctly, since it exists to serve the questions. What this page
    needs is the opposite: the result of an attempt that IS submitted.

    Only the totals, the pass mark and the visibility flag are selected. No
    options, no correctness, nothing about which answers were right.
  */
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(decodeURIComponent(token)) },
    select: {
      employeeId: true,
      inviteeName: true,
      assessment: { select: { id: true, title: true, showScoreToTaker: true, passMarkPercent: true } },
      response: {
        select: {
          submittedAt: true,
          scoredPoints: true,
          maxPoints: true,
          autoSubmitReason: true,
        },
      },
    },
  });

  const linkedCourse = invitation
    ? await prisma.trainingCourse.findFirst({
        where: { quizAssessmentId: invitation.assessment.id },
        select: {
          id: true,
          title: true,
          passScorePercent: true,
          maxQuizAttempts: true,
          quizCooldownHours: true,
          requireMaterialsReviewOnFail: true,
        },
      })
    : null;

  const trainingAssignment =
    linkedCourse && invitation?.employeeId
      ? await prisma.trainingAssignment.findUnique({
          where: {
            courseId_employeeId: {
              courseId: linkedCourse.id,
              employeeId: invitation.employeeId,
            },
          },
          select: {
            quizAttemptsCount: true,
            quizLockedAt: true,
            nextQuizAllowedAt: true,
          },
        })
      : null;

  const submitted = invitation?.response?.submittedAt ?? null;
  const showScore =
    (invitation?.assessment.showScoreToTaker === true || Boolean(linkedCourse)) &&
    submitted !== null &&
    (invitation?.response?.maxPoints ?? 0) > 0;

  const percent = showScore
    ? Math.round((invitation!.response!.scoredPoints! / invitation!.response!.maxPoints!) * 100)
    : null;

  const passMark = showScore
    ? linkedCourse?.passScorePercent ?? invitation!.assessment.passMarkPercent
    : null;
  const passed = passMark !== null && percent !== null ? percent >= passMark : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-secondary/40 px-4">
      <div className="mb-8">
        <Logo size="lg" />
      </div>
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <CheckCircle2 className="size-5" />
            {submitted ? "Thank you" : "Nothing to show"}
          </CardTitle>
          <CardDescription>
            {submitted
              ? `Your answers to “${invitation!.assessment.title}” have been recorded.`
              : "This link has no completed assessment against it."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {submitted && (
            <>
              {showScore ? (
                <div className="rounded-xl border border-border bg-muted/30 p-4">
                  <p className="text-2xl font-bold text-foreground">
                    {invitation!.response!.scoredPoints} / {invitation!.response!.maxPoints}
                  </p>
                  <p className="text-muted-foreground">
                    {percent}%
                    {passed !== null && (
                      <span className={passed ? "" : "text-destructive"}>
                        {" · "}
                        {passed ? "Passed" : "Not passed"}, {passMark}% needed
                      </span>
                    )}
                  </p>
                </div>
              ) : (
                /*
                  The default. Scores are for HR unless the assessment says
                  otherwise — a visible score turns a diagnostic into an exam,
                  people compare, and the honest answers stop arriving.
                */
                <p className="text-muted-foreground">
                  Your score is not shown here. Whoever sent this to you can discuss it with
                  you if that is useful.
                </p>
              )}
              {invitation?.response?.autoSubmitReason === "APP_SWITCH_LIMIT" && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                  This quiz was automatically submitted because you switched away from the quiz
                  more than once. This event has been logged for your supervisor.
                </div>
              )}
              {linkedCourse && (
                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-primary font-medium">
                  Result synced with your course &quot;{linkedCourse.title}&quot;. You can now return to your Basilissa Employee App.
                </div>
              )}
              {linkedCourse && passed === false && trainingAssignment && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-foreground space-y-1">
                  {trainingAssignment.quizLockedAt ? (
                    <p className="font-medium text-destructive">
                      You have used all {linkedCourse.maxQuizAttempts} attempts. A supervisor must
                      reset your attempts before you can try again.
                    </p>
                  ) : (
                    <>
                      <p className="font-medium">
                        Attempt {trainingAssignment.quizAttemptsCount} of{" "}
                        {linkedCourse.maxQuizAttempts} used.
                      </p>
                      {linkedCourse.quizCooldownHours > 0 && (
                        <p className="text-muted-foreground">
                          You can retry after {linkedCourse.quizCooldownHours} hours.
                        </p>
                      )}
                      {linkedCourse.requireMaterialsReviewOnFail && (
                        <p className="text-muted-foreground">
                          Remember to re-open the course PDF and video materials before retrying.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
              <p className="text-muted-foreground">
                You can close this page. The link will not work again.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
