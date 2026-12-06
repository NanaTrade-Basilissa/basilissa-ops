"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Loader2,
  Send,
  ShieldAlert,
} from "lucide-react";
import type { AssessmentQuestionKind } from "@prisma/client";
import type { AnswerState, SubmitState } from "@/lib/modules/assessments/actions";
import type { ExamConfig } from "@/lib/modules/assessments/taking";
import type { IntegrityEvent } from "@/lib/modules/assessments/exam-utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

type Question = {
  id: string;
  sectionTitle?: string;
  kind: AssessmentQuestionKind;
  text: string;
  required: boolean;
  options: { id: string; text: string }[];
  selectedOptionIds: string[];
  text_answer: string | null;
};

type Section = {
  id: string;
  title: string;
  description: string | null;
  questions: Question[];
};

function formatSeconds(totalSec: number): string {
  const clamped = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Answers are saved as they are chosen, not gathered up for one submit.
 *
 * Supports both classic multi-question mode and exam/anti-cheat mode:
 * - One question at a time (no going back)
 * - Per-question countdown timer (synced to server timestamp; unanswered = 0)
 * - Copy/select blocking
 * - App/tab switch detection (1st warn + log, 2nd auto-submit + log)
 */
export function AssessmentRunner({
  token,
  sections,
  declaredName,
  examConfig,
  saveAction,
  submitAction,
  advanceAction,
  recordIntegrityAction,
}: {
  token: string;
  sections: Section[];
  declaredName: string;
  examConfig: ExamConfig;
  saveAction: (prev: AnswerState, formData: FormData) => Promise<AnswerState>;
  submitAction: (prev: SubmitState, formData?: FormData) => Promise<SubmitState>;
  advanceAction: (fromIndex: number) => Promise<{
    ok: boolean;
    currentQuestionIndex?: number;
    currentQuestionStartedAt?: string;
    reachedEnd?: boolean;
  }>;
  recordIntegrityAction: (
    event: IntegrityEvent,
  ) => Promise<{ ok: boolean; appSwitchCount: number; autoSubmitted: boolean }>;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, { options: string[]; text: string }>>(() =>
    Object.fromEntries(
      sections.flatMap((section) =>
        section.questions.map((question) => [
          question.id,
          { options: question.selectedOptionIds, text: question.text_answer ?? "" },
        ]),
      ),
    ),
  );
  const [saving, setSaving] = useState<Record<string, "saving" | "saved" | "failed">>({});
  const [submitState, setSubmitState] = useState<SubmitState>(undefined);
  const [isSubmitting, startSubmit] = useTransition();
  const [isAdvancing, setIsAdvancing] = useState(false);

  // Single-question exam state
  const allQuestions = sections.flatMap((s) => s.questions);
  const [currentIndex, setCurrentIndex] = useState<number>(examConfig.currentQuestionIndex);
  const [questionStartedAt, setQuestionStartedAt] = useState<number>(() =>
    examConfig.currentQuestionStartedAt
      ? new Date(examConfig.currentQuestionStartedAt).getTime()
      : Date.now(),
  );
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    if (!examConfig.secondsPerQuestion) return 0;
    const startMs = examConfig.currentQuestionStartedAt
      ? new Date(examConfig.currentQuestionStartedAt).getTime()
      : Date.now();
    const elapsed = (Date.now() - startMs) / 1000;
    return Math.max(0, examConfig.secondsPerQuestion - elapsed);
  });

  // App/tab switch detection state
  const [switchCount, setSwitchCount] = useState<number>(examConfig.appSwitchCount);
  const [showSwitchWarning, setShowSwitchWarning] = useState<boolean>(false);
  const [autoSubmittingNotice, setAutoSubmittingNotice] = useState<string | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const currentIndexRef = useRef<number>(currentIndex);
  const timerHandledRef = useRef<number>(-1);
  const isFinalizingRef = useRef<boolean>(false);

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  const unanswered = new Set(submitState?.unanswered ?? []);

  const persist = useCallback(
    async (question: Question, next: { options: string[]; text: string }) => {
      setSaving((s) => ({ ...s, [question.id]: "saving" }));

      const formData = new FormData();
      formData.set("questionId", question.id);
      for (const id of next.options) formData.append("optionId", id);
      if (question.kind === "FREE_TEXT") formData.set("text", next.text);

      const result = await saveAction(undefined, formData);
      setSaving((s) => ({
        ...s,
        [question.id]: result?.savedQuestionId ? "saved" : "failed",
      }));
    },
    [saveAction],
  );

  function choose(question: Question, optionId: string) {
    const current = answers[question.id] ?? { options: [], text: "" };
    const options =
      question.kind === "MULTI_CHOICE"
        ? current.options.includes(optionId)
          ? current.options.filter((id) => id !== optionId)
          : [...current.options, optionId]
        : [optionId];

    const next = { ...current, options };
    setAnswers((a) => ({ ...a, [question.id]: next }));
    void persist(question, next);
  }

  function write(question: Question, text: string) {
    const next = { ...(answers[question.id] ?? { options: [], text: "" }), text };
    setAnswers((a) => ({ ...a, [question.id]: next }));
  }

  const finalizeSubmit = useCallback(
    (force: boolean, autoSubmitReason?: string) => {
      if (isFinalizingRef.current) return;
      isFinalizingRef.current = true;
      startSubmit(async () => {
        const formData = new FormData();
        formData.set("answersPayload", JSON.stringify(answers));
        if (force) formData.set("force", "true");
        if (autoSubmitReason) formData.set("autoSubmitReason", autoSubmitReason);
        const res = await submitAction(undefined, formData);
        if (res?.error) {
          isFinalizingRef.current = false;
          setSubmitState(res);
        }
      });
    },
    [answers, submitAction],
  );

  const handleAdvance = useCallback(
    async (triggeredByTimer = false) => {
      if (isAdvancing || isFinalizingRef.current) return;
      const q = allQuestions[currentIndex];
      if (!q) return;

      // Flush free-text answer before moving on
      if (q.kind === "FREE_TEXT") {
        const ans = answers[q.id];
        if (ans?.text?.trim()) {
          await persist(q, ans);
        }
      }

      const isLast = currentIndex >= allQuestions.length - 1;
      if (isLast) {
        finalizeSubmit(true, triggeredByTimer ? "TIME_EXPIRED" : undefined);
        return;
      }

      setIsAdvancing(true);
      try {
        const res = await advanceAction(currentIndex);
        if (res.ok && res.reachedEnd) {
          finalizeSubmit(true, triggeredByTimer ? "TIME_EXPIRED" : undefined);
          return;
        }
        const nextIdx = res.ok && res.currentQuestionIndex !== undefined
          ? res.currentQuestionIndex
          : currentIndex + 1;
        const nextStart = res.ok && res.currentQuestionStartedAt
          ? new Date(res.currentQuestionStartedAt).getTime()
          : Date.now();
        setCurrentIndex(nextIdx);
        setQuestionStartedAt(nextStart);
        if (examConfig.secondsPerQuestion) {
          setSecondsLeft(examConfig.secondsPerQuestion);
        }
      } finally {
        setIsAdvancing(false);
      }
    },
    [
      advanceAction,
      allQuestions,
      answers,
      currentIndex,
      examConfig.secondsPerQuestion,
      finalizeSubmit,
      isAdvancing,
      persist,
    ],
  );

  // Per-question countdown timer
  useEffect(() => {
    if (!examConfig.oneQuestionAtATime || !examConfig.secondsPerQuestion) return;
    const limit = examConfig.secondsPerQuestion;

    const tick = () => {
      const elapsed = (Date.now() - questionStartedAt) / 1000;
      const remaining = Math.max(0, limit - elapsed);
      setSecondsLeft(remaining);
      if (remaining <= 0 && timerHandledRef.current !== currentIndex) {
        timerHandledRef.current = currentIndex;
        void handleAdvance(true);
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [examConfig.oneQuestionAtATime, examConfig.secondsPerQuestion, questionStartedAt, currentIndex, handleAdvance]);

  // App / Tab switch detection (visibilitychange)
  useEffect(() => {
    if (!examConfig.enforceAppSwitchLimit) return;

    const handleVisibilityChange = () => {
      if (isFinalizingRef.current) return;

      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === "visible" && hiddenAtRef.current !== null) {
        const leftAtMs = hiddenAtRef.current;
        const returnedAtMs = Date.now();
        hiddenAtRef.current = null;
        const durationMs = Math.max(0, returnedAtMs - leftAtMs);

        // Ignore sub-250ms OS focus flickers (e.g., system volume HUD)
        if (durationMs < 250) return;

        void (async () => {
          const res = await recordIntegrityAction({
            type: "APP_SWITCH",
            leftAt: new Date(leftAtMs).toISOString(),
            returnedAt: new Date(returnedAtMs).toISOString(),
            durationMs,
            questionIndex: currentIndexRef.current,
          });
          if (!res.ok) return;
          setSwitchCount(res.appSwitchCount);
          if (res.autoSubmitted) {
            isFinalizingRef.current = true;
            setAutoSubmittingNotice(
              "You switched away from the quiz a second time. Your answers have been submitted automatically.",
            );
            router.replace(`/assessment/${encodeURIComponent(token)}/done`);
          } else {
            setShowSwitchWarning(true);
          }
        })();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [examConfig.enforceAppSwitchLimit, recordIntegrityAction, router, token]);

  const answeredCount = allQuestions.filter((q) => {
    const answer = answers[q.id];
    return q.kind === "FREE_TEXT"
      ? (answer?.text ?? "").trim().length > 0
      : (answer?.options.length ?? 0) > 0;
  }).length;

  const antiCopyProps = examConfig.blockCopySelect
    ? {
        className: "space-y-6 select-none",
        style: {
          userSelect: "none" as const,
          WebkitUserSelect: "none" as const,
          WebkitTouchCallout: "none" as const,
        },
        onCopy: (e: React.ClipboardEvent) => e.preventDefault(),
        onCut: (e: React.ClipboardEvent) => e.preventDefault(),
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : { className: "space-y-6" };

  // =========================================================================
  // SINGLE-QUESTION / TIMED EXAM MODE
  // =========================================================================
  if (examConfig.oneQuestionAtATime) {
    const question = allQuestions[currentIndex];
    const total = allQuestions.length;
    const isLast = currentIndex >= total - 1;
    const progressPercent = total > 0 ? Math.round(((currentIndex + 1) / total) * 100) : 0;

    if (!question) {
      return (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No questions available for this quiz.
          </CardContent>
        </Card>
      );
    }

    const answer = answers[question.id] ?? { options: [], text: "" };
    const status = saving[question.id];
    const isLowTime = examConfig.secondsPerQuestion !== null && secondsLeft <= 10;
    const isWarnTime =
      examConfig.secondsPerQuestion !== null && secondsLeft > 10 && secondsLeft <= 15;

    return (
      <div {...antiCopyProps}>
        {autoSubmittingNotice && (
          <Alert variant="destructive">
            <ShieldAlert className="size-4" />
            <AlertDescription>{autoSubmittingNotice}</AlertDescription>
          </Alert>
        )}

        {showSwitchWarning && !autoSubmittingNotice && (
          <div className="rounded-xl border-2 border-amber-500 bg-amber-500/10 p-4 text-sm">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
              <div className="flex-1 space-y-2">
                <p className="font-semibold text-foreground">
                  Warning (1 of 1): App switch detected
                </p>
                <p className="text-xs text-muted-foreground">
                  Leaving the quiz has been logged for your supervisor. Switching away one more
                  time will automatically submit your quiz immediately.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShowSwitchWarning(false)}
                >
                  I understand, continue quiz
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Sticky exam progress & per-question countdown bar */}
        <div className="sticky top-2 z-20 rounded-xl border border-border bg-card/95 p-3.5 shadow-sm backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-muted-foreground">
                Question {currentIndex + 1} of {total}
                {question.sectionTitle ? ` · ${question.sectionTitle}` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {declaredName}
                {examConfig.enforceAppSwitchLimit && switchCount > 0 && (
                  <span className="ml-2 font-medium text-amber-600">
                    · {switchCount} switch warning
                  </span>
                )}
              </p>
            </div>

            {examConfig.secondsPerQuestion !== null && (
              <div
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold tabular-nums ${
                  isLowTime
                    ? "animate-pulse border-destructive bg-destructive/10 text-destructive"
                    : isWarnTime
                      ? "border-amber-500 bg-amber-500/10 text-amber-700"
                      : "border-border bg-muted/50 text-foreground"
                }`}
              >
                <Clock className="size-4" />
                {formatSeconds(secondsLeft)}
              </div>
            )}
          </div>
          <Progress value={progressPercent} className="mt-2.5 h-1.5" />
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-medium leading-relaxed">
              {currentIndex + 1}. {question.text}
            </CardTitle>
            {question.kind === "MULTI_CHOICE" && (
              <CardDescription className="text-xs">Choose all that apply.</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {question.kind === "FREE_TEXT" ? (
              <Textarea
                rows={4}
                value={answer.text}
                onChange={(e) => write(question, e.target.value)}
                onBlur={() => void persist(question, answer)}
                aria-label={question.text}
              />
            ) : (
              <div className="space-y-2.5">
                {question.options.map((option) => {
                  const checked = answer.options.includes(option.id);
                  return (
                    <Label
                      key={option.id}
                      className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3.5 text-sm font-normal transition-colors has-checked:border-primary has-checked:bg-primary/5"
                    >
                      <input
                        type={question.kind === "MULTI_CHOICE" ? "checkbox" : "radio"}
                        name={question.id}
                        value={option.id}
                        checked={checked}
                        onChange={() => choose(question, option.id)}
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                      />
                      <span className="leading-snug">{option.text}</span>
                    </Label>
                  );
                })}
              </div>
            )}

            <p className="h-4 text-xs text-muted-foreground">
              {status === "saving" && "Saving…"}
              {status === "saved" && (
                <span className="inline-flex items-center gap-1">
                  <Check className="size-3" /> Saved
                </span>
              )}
              {status === "failed" && (
                <span className="text-destructive">
                  Not saved. Check your connection and tap your answer again.
                </span>
              )}
            </p>
          </CardContent>
        </Card>

        {submitState?.error && (
          <Alert variant="destructive">
            <AlertDescription>{submitState.error}</AlertDescription>
          </Alert>
        )}

        <Button
          type="button"
          className="w-full"
          disabled={isAdvancing || isSubmitting}
          onClick={() => void handleAdvance(false)}
        >
          {isAdvancing || isSubmitting ? (
            <Loader2 className="size-4 animate-spin" />
          ) : isLast ? (
            <Send className="size-4" />
          ) : (
            <ArrowRight className="size-4" />
          )}
          {isLast ? "Finish and submit" : "Next question"}
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          You cannot go back to previous questions.
          {examConfig.secondsPerQuestion !== null &&
            " Unanswered questions when time runs out count as wrong."}
        </p>
      </div>
    );
  }

  // =========================================================================
  // CLASSIC MULTI-QUESTION MODE
  // =========================================================================
  return (
    <div {...antiCopyProps}>
      {showSwitchWarning && !autoSubmittingNotice && (
        <div className="rounded-xl border-2 border-amber-500 bg-amber-500/10 p-4 text-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div className="flex-1 space-y-2">
              <p className="font-semibold text-foreground">
                Warning (1 of 1): App switch detected
              </p>
              <p className="text-xs text-muted-foreground">
                Leaving the quiz has been logged for your supervisor. Switching away one more time
                will automatically submit your quiz immediately.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setShowSwitchWarning(false)}
              >
                I understand, continue quiz
              </Button>
            </div>
          </div>
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        Answering as <span className="font-medium text-foreground">{declaredName}</span> ·{" "}
        {answeredCount} of {allQuestions.length} answered
      </p>

      {sections.map((section, index) => (
        <Card key={section.id}>
          <CardHeader>
            <CardTitle className="text-lg">
              <span className="text-muted-foreground">Section {index + 1} · </span>
              {section.title}
            </CardTitle>
            {section.description && <CardDescription>{section.description}</CardDescription>}
          </CardHeader>
          <CardContent className="space-y-8">
            {section.questions.map((question, qIndex) => {
              const answer = answers[question.id] ?? { options: [], text: "" };
              const status = saving[question.id];
              const missing = unanswered.has(question.id);

              return (
                <fieldset
                  key={question.id}
                  className={missing ? "rounded-lg border border-destructive/40 p-3" : undefined}
                >
                  <legend className="mb-2 text-sm font-medium">
                    {qIndex + 1}. {question.text}
                    {!question.required && (
                      <span className="ml-1 font-normal text-muted-foreground">(optional)</span>
                    )}
                  </legend>

                  {question.kind === "MULTI_CHOICE" && (
                    <p className="mb-2 text-xs text-muted-foreground">Choose all that apply.</p>
                  )}

                  {question.kind === "FREE_TEXT" ? (
                    <Textarea
                      rows={4}
                      value={answer.text}
                      onChange={(e) => write(question, e.target.value)}
                      // Saved when focus leaves, rather than per keystroke: a
                      // request per character would be unusable on mobile data.
                      onBlur={() => void persist(question, answer)}
                      aria-label={question.text}
                    />
                  ) : (
                    <div className="space-y-2">
                      {question.options.map((option) => {
                        const checked = answer.options.includes(option.id);
                        return (
                          <Label
                            key={option.id}
                            className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-sm font-normal has-checked:border-primary has-checked:bg-primary/5"
                          >
                            <input
                              type={question.kind === "MULTI_CHOICE" ? "checkbox" : "radio"}
                              name={question.id}
                              value={option.id}
                              checked={checked}
                              onChange={() => choose(question, option.id)}
                              className="mt-0.5 size-4 accent-primary"
                            />
                            <span>{option.text}</span>
                          </Label>
                        );
                      })}
                    </div>
                  )}

                  <p className="mt-1.5 h-4 text-xs text-muted-foreground">
                    {status === "saving" && "Saving…"}
                    {status === "saved" && (
                      <span className="inline-flex items-center gap-1">
                        <Check className="size-3" /> Saved
                      </span>
                    )}
                    {status === "failed" && (
                      <span className="text-destructive">
                        Not saved. Check your connection and try again.
                      </span>
                    )}
                    {missing && !status && (
                      <span className="text-destructive">This one still needs an answer.</span>
                    )}
                  </p>
                </fieldset>
              );
            })}
          </CardContent>
        </Card>
      ))}

      {submitState?.error && (
        <Alert variant="destructive">
          <AlertDescription>{submitState.error}</AlertDescription>
        </Alert>
      )}

      <Button
        type="button"
        className="w-full"
        disabled={isSubmitting}
        onClick={() => finalizeSubmit(false)}
      >
        {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        Finish and submit
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        Your answers are saved as you go. Submitting closes the assessment and the link stops
        working.
      </p>
    </div>
  );
}
