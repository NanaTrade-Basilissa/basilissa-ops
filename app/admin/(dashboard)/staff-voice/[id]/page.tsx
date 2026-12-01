import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  ClipboardCheck,
  Lock,
  MessageSquareHeart,
  MessageSquareText,
  Settings2,
  Store,
} from "lucide-react";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  getSurveyAccess,
  getSurveyWorkspaceData,
} from "@/lib/modules/staff-voice/server";
import { getEnv } from "@/lib/platform/env";
import { DISPLAY_TIMEZONE } from "@/lib/platform/constants";
import { PageHeader, PageShell } from "@/components/admin/page-shell";
import { StatCard } from "@/components/admin/stat-card";
import { StaffVoiceQrButton } from "@/components/admin/staff-voice-qr-button";
import { StaffVoiceViewersDialog } from "@/components/admin/staff-voice-viewers-dialog";
import { StaffVoiceQuestionsBuilder } from "@/components/admin/staff-voice-questions-builder";
import { StaffVoiceSurveySettings } from "@/components/admin/staff-voice-survey-settings";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Staff Voice Workspace",
};
export const dynamic = "force-dynamic";

function formatDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: DISPLAY_TIMEZONE,
  }).format(d);
}

export default async function AdminStaffVoiceWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ branchId?: string; role?: string; tab?: string }>;
}) {
  const { id } = await params;
  const actor = await requirePermission("admin:access");
  const access = await getSurveyAccess(actor, id);

  if (!access.canViewResponses) {
    return (
      <PageShell>
        <PageHeader title="Staff Voice" description="Confidential anonymous employee feedback." />
        <Card className="max-w-lg">
          <CardContent className="p-8 text-center space-y-3">
            <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Lock className="size-5" />
            </div>
            <h2 className="text-base font-semibold text-foreground">Restricted Access</h2>
            <p className="text-xs text-muted-foreground">
              You are not listed as an authorized viewer for this survey.
            </p>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const sp = await searchParams;
  const branchId = sp.branchId || undefined;
  const staffRole = sp.role || undefined;
  const defaultTab = sp.tab === "questions" || sp.tab === "settings" ? sp.tab : "analytics";

  const data = await getSurveyWorkspaceData(id, { branchId, staffRole });
  if (!data) notFound();

  const staffVoiceUrl = `${getEnv().NEXT_PUBLIC_APP_URL}/staff-voice/${data.survey.slug}`;

  const userOptions = data.allDashboardUsers.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    roleLabel:
      u.customRole?.name ??
      u.roleAssignments.map((r) => r.role.replace(/_/g, " ")).join(", ") ??
      "User",
  }));

  return (
    <PageShell>
      <div className="mb-2">
        <Link
          href="/admin/staff-voice"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="size-3.5" />
          All Staff Voice Surveys
        </Link>
      </div>

      <PageHeader
        title={data.survey.title}
        description={
          data.survey.description ||
          "100% anonymous employee feedback. Questions remain editable even after publishing."
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Badge
              variant="outline"
              className={cn(
                "text-xs font-semibold",
                data.survey.status === "PUBLISHED"
                  ? "border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : data.survey.status === "CLOSED"
                    ? "bg-muted text-muted-foreground"
                    : "border-amber-500/30 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
              )}
            >
              {data.survey.status === "PUBLISHED"
                ? "Published"
                : data.survey.status === "CLOSED"
                  ? "Closed"
                  : "Draft"}
            </Badge>
            <StaffVoiceQrButton
              surveyId={data.survey.id}
              title={`${data.survey.title} — QR Code`}
              staffVoiceUrl={staffVoiceUrl}
            />
            {access.canManage && (
              <StaffVoiceViewersDialog
                surveyId={data.survey.id}
                users={userOptions}
                initialViewerIds={data.viewerUserIds}
              />
            )}
          </div>
        }
      />

      <Tabs defaultValue={defaultTab}>
        <TabsList
          variant="line"
          className="w-full justify-start rounded-none border-b border-border bg-transparent p-0"
        >
          <TabsTrigger value="analytics" className="gap-1.5">
            <BarChart3 className="size-4" />
            Analytics &amp; Responses ({data.stats.totalSubmissions})
          </TabsTrigger>
          <TabsTrigger value="questions" className="gap-1.5">
            <ClipboardCheck className="size-4" />
            Questions ({data.questions.length})
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5">
            <Settings2 className="size-4" />
            Settings
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: PER-QUESTION ANALYTICS & RESPONSES */}
        <TabsContent value="analytics" className="space-y-6 pt-6">
          {/* Filter bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1">
              <StatCard
                label="Total Responses"
                value={String(data.stats.totalSubmissions)}
                subtext="100% anonymous"
                icon={MessageSquareHeart}
                tone="info"
              />
              <StatCard
                label="Branches Represented"
                value={String(data.stats.branchesRepresented)}
                subtext={`Across ${data.branches.length} active branches`}
                icon={Store}
                tone="default"
              />
              <StatCard
                label="Written Comments"
                value={String(data.stats.writtenCount)}
                subtext="Responses with open text"
                icon={MessageSquareText}
                tone="default"
              />
            </div>
          </div>

          <Card>
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <p className="text-xs font-medium text-muted-foreground">
                Filter analytics &amp; responses for this survey:
              </p>
              <form method="GET" className="flex items-center gap-2 flex-wrap">
                <select
                  name="branchId"
                  defaultValue={branchId ?? ""}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="">All branches</option>
                  {data.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <select
                  name="role"
                  defaultValue={staffRole ?? ""}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="">All roles</option>
                  {data.roles.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-8 text-xs")}
                >
                  Apply Filter
                </button>
                {(branchId || staffRole) && (
                  <Link
                    href={`/admin/staff-voice/${data.survey.id}`}
                    className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 text-xs")}
                  >
                    Reset
                  </Link>
                )}
              </form>
            </CardContent>
          </Card>

          {/* Per-Question Analytics Cards */}
          <div className="space-y-4">
            <h2 className="font-heading text-sm font-semibold text-foreground">
              Question-by-Question Analytics
            </h2>

            {data.questionAnalytics.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-xs text-muted-foreground">
                  No questions yet. Switch to the <strong>Questions</strong> tab to add questions.
                </CardContent>
              </Card>
            ) : (
              data.questionAnalytics.map((qa, idx) => (
                <Card key={qa.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-[11px] font-semibold">
                            Q{idx + 1}
                          </Badge>
                          <Badge variant="secondary" className="text-[11px]">
                            {qa.type === "RATING" ? "Rating (1–5)" : "Written Answer"}
                          </Badge>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {qa.count} {qa.count === 1 ? "response" : "responses"}
                          </span>
                        </div>
                        <CardTitle className="text-sm font-semibold leading-snug pt-1">
                          {qa.text}
                        </CardTitle>
                      </div>
                      {qa.type === "RATING" && qa.count > 0 && (
                        <div className="text-right shrink-0">
                          <p className="font-heading text-lg font-bold tabular-nums text-foreground">
                            {qa.avg}
                            <span className="text-xs font-normal text-muted-foreground"> / 5</span>
                          </p>
                          <p className="text-[10px] text-muted-foreground">Average</p>
                        </div>
                      )}
                    </div>
                  </CardHeader>

                  <CardContent className="pt-0 pb-5">
                    {qa.type === "RATING" ? (
                      qa.count === 0 ? (
                        <p className="text-xs text-muted-foreground">No ratings yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {([5, 4, 3, 2, 1] as const).map((rating) => {
                            const n = qa.distribution[rating];
                            const pct = qa.count > 0 ? Math.round((n / qa.count) * 100) : 0;
                            return (
                              <div
                                key={rating}
                                className="grid grid-cols-[44px_1fr_72px] items-center gap-3 text-xs"
                              >
                                <span className="font-medium text-muted-foreground tabular-nums">
                                  {rating} {rating === 5 ? "★" : rating === 1 ? "· Low" : ""}
                                </span>
                                <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                                  <div
                                    className={cn(
                                      "h-full rounded-full transition-all",
                                      rating >= 4
                                        ? "bg-emerald-500"
                                        : rating === 3
                                          ? "bg-amber-500"
                                          : "bg-destructive",
                                    )}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="text-right tabular-nums text-muted-foreground">
                                  <strong className="text-foreground">{n}</strong> ({pct}%)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : qa.writtenReplies.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No written replies yet.</p>
                    ) : (
                      <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                        {qa.writtenReplies.map((r) => (
                          <div
                            key={r.id}
                            className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-1.5"
                          >
                            <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                              <span className="font-semibold text-foreground">{r.branchName}</span>
                              <span>·</span>
                              <span>{r.staffRole}</span>
                              <span>·</span>
                              <span>{formatDateTime(r.submittedAt)}</span>
                            </div>
                            <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                              {r.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))
            )}
          </div>

          {/* Individual Anonymous Submissions */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">
                All Anonymous Submissions ({data.submissions.length})
              </CardTitle>
              <CardDescription className="text-xs">
                Individual anonymous replies for this survey (no names or exam scores).
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0 pb-5">
              {data.submissions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/70 bg-muted/20 py-10 px-4 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-foreground">No responses yet</p>
                  <p className="text-xs text-muted-foreground">
                    Share the <strong>Staff Voice QR</strong> above to start collecting responses.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.submissions.map((sub) => {
                    const ratingAnswers = sub.answers.filter((a) => a.question.type === "RATING");
                    const textAnswers = sub.answers.filter(
                      (a) => a.question.type === "TEXT" && a.textResponse?.trim(),
                    );
                    return (
                      <div
                        key={sub.id}
                        className="rounded-lg border border-border bg-card p-4 space-y-3"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="text-xs font-semibold">
                            {sub.branch?.name ?? "Unspecified Branch"}
                          </Badge>
                          <Badge variant="secondary" className="text-xs">
                            {sub.staffRole}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {formatDateTime(sub.submittedAt)}
                          </span>
                        </div>

                        {ratingAnswers.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {ratingAnswers.map((a) => (
                              <div
                                key={a.id}
                                className="rounded-md bg-muted/50 px-2.5 py-1 text-[11px] flex items-center gap-1.5"
                              >
                                <span className="text-muted-foreground">
                                  {a.question.shortLabel || a.question.text}:
                                </span>
                                <span className="font-bold text-foreground tabular-nums">
                                  {a.score}/5
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {textAnswers.length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-border/40">
                            {textAnswers.map((a) => (
                              <div key={a.id} className="space-y-0.5">
                                <p className="text-[11px] font-semibold text-muted-foreground">
                                  {a.question.shortLabel || a.question.text}
                                </p>
                                <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                                  {a.textResponse}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: QUESTIONS (Always editable even when Published!) */}
        <TabsContent value="questions" className="space-y-6 pt-6">
          <StaffVoiceQuestionsBuilder
            surveyId={data.survey.id}
            questions={data.allQuestions.map((q) => ({
              id: q.id,
              text: q.text,
              shortLabel: q.shortLabel,
              type: q.type,
              order: q.order,
              isRequired: q.isRequired,
              isActive: q.isActive,
            }))}
            editable={access.canManage}
          />
        </TabsContent>

        {/* TAB 3: SETTINGS */}
        <TabsContent value="settings" className="space-y-6 pt-6">
          <StaffVoiceSurveySettings
            surveyId={data.survey.id}
            initialTitle={data.survey.title}
            initialDescription={data.survey.description}
            initialStatus={data.survey.status}
            editable={access.canManage}
          />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
