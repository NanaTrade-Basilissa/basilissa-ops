"use client";

import { useActionState, useState } from "react";
import { CheckCircle2, Loader2, Save } from "lucide-react";
import type { AssessmentFormState } from "@/lib/modules/assessments/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SettingsRow } from "@/components/admin/settings-row";

/** A labeled group of fields, without its own `<form>` — this whole page is one submission. */
function SettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

export function AssessmentDetailsForm({
  action,
  submitLabel,
  values,
}: {
  action: (prev: AssessmentFormState, formData: FormData) => Promise<AssessmentFormState>;
  submitLabel: string;
  values?: {
    title: string;
    description: string | null;
    showScoreToTaker: boolean;
    passMarkPercent: number | null;
    invitationsExpire: boolean;
    invitationTtlHours: number;
    secondsPerQuestion?: number | null;
    oneQuestionAtATime?: boolean;
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    drawCount?: number | null;
    enforceAppSwitchLimit?: boolean;
    blockCopySelect?: boolean;
  };
}) {
  const [state, formAction, isPending] = useActionState<AssessmentFormState, FormData>(
    action,
    undefined,
  );
  const errors = state?.fieldErrors ?? {};
  const [invitationsExpire, setInvitationsExpire] = useState(values?.invitationsExpire ?? true);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {state?.error && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state?.saved && (
        <Alert>
          <CheckCircle2 className="size-4" />
          <AlertDescription>Saved.</AlertDescription>
        </Alert>
      )}

      <SettingsGroup title="General">
        <div className="space-y-1.5">
          <Label htmlFor="title">Title</Label>
          <Input
            id="title"
            name="title"
            required
            defaultValue={values?.title}
            placeholder="Food safety refresher"
          />
          {errors.title && <p className="text-xs text-destructive">{errors.title}</p>}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="description">
            Introduction <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id="description"
            name="description"
            rows={3}
            defaultValue={values?.description ?? ""}
            aria-describedby="description-hint"
          />
          <p id="description-hint" className="text-xs text-muted-foreground">
            Shown at the top of the assessment, before the first question.
          </p>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Scoring">
        {/*
          Off by default and worth explaining, because the reflex is to turn
          it on.
        */}
        <div className="divide-y divide-border">
          <SettingsRow
            htmlFor="showScoreToTaker"
            label="Show the score to the person taking it"
            description="Off by default. A visible score turns a diagnostic into an exam. People compare results, and the honest answers you wanted stop arriving. Leave it off unless the score itself is the point."
            control={
              <Switch
                id="showScoreToTaker"
                name="showScoreToTaker"
                defaultChecked={values?.showScoreToTaker ?? false}
              />
            }
          />
        </div>

        {/*
          Not offered on the create form (`values` is only passed when editing):
          a threshold is meaningless before the points it is a threshold OF
          exist, and there are none until questions are added.
        */}
        {values && (
          <div className="space-y-1.5">
            <Label htmlFor="passMarkPercent">
              Pass mark <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="passMarkPercent"
              name="passMarkPercent"
              type="number"
              min={0}
              max={100}
              inputMode="numeric"
              defaultValue={values.passMarkPercent ?? ""}
              placeholder="No pass mark"
              className="max-w-[10rem]"
              aria-describedby="passMarkPercent-hint"
            />
            {errors.passMarkPercent && (
              <p className="text-xs text-destructive">{errors.passMarkPercent}</p>
            )}
            <p id="passMarkPercent-hint" className="text-xs text-muted-foreground">
              Percent of points needed to pass. Leave blank if this is a diagnostic rather than a
              test: nothing will be marked pass or fail. Shown to the taker only alongside the
              score, so it stays hidden whenever the score does.
            </p>
          </div>
        )}
      </SettingsGroup>

      {/* Same reasoning as pass mark: nothing to expire before a link exists. */}
      {values && (
        <SettingsGroup title="Access" description="Controls how long an issued link stays usable.">
          <div className="divide-y divide-border">
            <SettingsRow
              htmlFor="invitationsExpire"
              label="Links expire on their own"
              description="Off means an issued link only stops working once the person submits it (or you withdraw it). It never times out on a clock."
              control={
                <Switch
                  id="invitationsExpire"
                  name="invitationsExpire"
                  checked={invitationsExpire}
                  onChange={(e) => setInvitationsExpire(e.target.checked)}
                />
              }
            />
          </div>
          {invitationsExpire && (
            <div className="space-y-1.5 pl-[calc(1rem+0.75rem)]">
              <Label htmlFor="invitationTtlHours">Expires after (hours)</Label>
              <Input
                id="invitationTtlHours"
                name="invitationTtlHours"
                type="number"
                min={1}
                max={24 * 365}
                inputMode="numeric"
                defaultValue={values.invitationTtlHours}
                className="max-w-[10rem]"
                aria-describedby="invitationTtlHours-hint"
              />
              {errors.invitationTtlHours && (
                <p className="text-xs text-destructive">{errors.invitationTtlHours}</p>
              )}
              <p id="invitationTtlHours-hint" className="text-xs text-muted-foreground">
                168 is a week. Applies to links issued from now on — one already sent keeps the
                expiry it was given.
              </p>
            </div>
          )}
        </SettingsGroup>
      )}

      {values && (
        <SettingsGroup
          title="Exam & Anti-Cheat"
          description="Controls per-question timing, randomization, copy protection, and app-switch enforcement. Ideal for Training Hub quizzes."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="secondsPerQuestion">
                Seconds per question <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="secondsPerQuestion"
                name="secondsPerQuestion"
                type="number"
                min={10}
                max={600}
                inputMode="numeric"
                defaultValue={values.secondsPerQuestion ?? ""}
                placeholder="e.g. 45"
                className="max-w-[10rem]"
              />
              {errors.secondsPerQuestion && (
                <p className="text-xs text-destructive">{errors.secondsPerQuestion}</p>
              )}
              <p className="text-xs text-muted-foreground">
                Leave blank for untimed. Setting a timer automatically enforces one question at a
                time; unanswered questions count as wrong.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="drawCount">
                Random question draw <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="drawCount"
                name="drawCount"
                type="number"
                min={1}
                max={500}
                inputMode="numeric"
                defaultValue={values.drawCount ?? ""}
                placeholder="e.g. 25"
                className="max-w-[10rem]"
              />
              {errors.drawCount && <p className="text-xs text-destructive">{errors.drawCount}</p>}
              <p className="text-xs text-muted-foreground">
                Randomly draw this many questions from the full bank per attempt (e.g. 25 of 40).
                Leave blank to include every question.
              </p>
            </div>
          </div>

          <div className="divide-y divide-border">
            <SettingsRow
              htmlFor="oneQuestionAtATime"
              label="One question at a time (no going back)"
              description="Locks the quiz to a single-question stepper so staff cannot return to earlier questions."
              control={
                <Switch
                  id="oneQuestionAtATime"
                  name="oneQuestionAtATime"
                  defaultChecked={values.oneQuestionAtATime ?? false}
                />
              }
            />
            <SettingsRow
              htmlFor="shuffleQuestions"
              label="Shuffle question order per attempt"
              description="Every person and every retry gets a different question sequence."
              control={
                <Switch
                  id="shuffleQuestions"
                  name="shuffleQuestions"
                  defaultChecked={values.shuffleQuestions ?? false}
                />
              }
            />
            <SettingsRow
              htmlFor="shuffleOptions"
              label="Shuffle answer choices per attempt"
              description="Randomizes A/B/C/D options per question so answer keys cannot be shared."
              control={
                <Switch
                  id="shuffleOptions"
                  name="shuffleOptions"
                  defaultChecked={values.shuffleOptions ?? false}
                />
              }
            />
            <SettingsRow
              htmlFor="enforceAppSwitchLimit"
              label="Detect leaving the app (1st warns, 2nd auto-submits)"
              description="Logs every switch away from the quiz for supervisors. First switch shows a warning; second switch submits the quiz immediately."
              control={
                <Switch
                  id="enforceAppSwitchLimit"
                  name="enforceAppSwitchLimit"
                  defaultChecked={values.enforceAppSwitchLimit ?? false}
                />
              }
            />
            <SettingsRow
              htmlFor="blockCopySelect"
              label="Block copy, select, and long-press"
              description="Prevents copying question text or selecting answers to paste into a search."
              control={
                <Switch
                  id="blockCopySelect"
                  name="blockCopySelect"
                  defaultChecked={values.blockCopySelect ?? false}
                />
              }
            />
          </div>
        </SettingsGroup>
      )}

      <Button type="submit" disabled={isPending}>
        {isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
        {submitLabel}
      </Button>
    </form>
  );
}
