import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BarChart3,
  ChevronLeft,
  ClipboardCheck,
  Lock,
  MessageSquareHeart,
  MessageSquareText,
  Settings2,
  Store,
  Users,
} from "lucide-react";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  getSurveyAccess,
  getSurveyWorkspaceData,
} from "@/lib/modules/staff-voice/server";
import { getEnv } from "@/lib/platform/env";
import { DISPLAY_TIMEZONE } from "@/lib/platform/constants";
import { StatCard } from "@/components/admin/stat-card";
import { DataTablePagination } from "@/components/admin/data-table-pagination";
import { StaffVoiceQrButton } from "@/components/admin/staff-voice-qr-button";
import { StaffVoiceViewersDialog } from "@/components/admin/staff-voice-viewers-dialog";
import { StaffVoiceQuestionsBuilder } from "@/components/admin/staff-voice-questions-builder";
import { StaffVoiceSurveySettings } from "@/components/admin/staff-voice-survey-settings";
import {
  StaffVoiceResponsesTable,
  type StaffVoiceSubmissionRow,
} from "@/components/admin/staff-voice-responses-table";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Staff Voice Dashboard",
};
export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;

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
  searchParams: Promise<{ branchId?: string; role?: string; tab?: string; page?: string }>;
}) {
  const { id } = await params;
  const actor = await requirePermission("admin:access");
  const access = await getSurveyAccess(actor, id);

  if (!access.canViewResponses) {
    return (
      <div className="space-y-6">
        <Link
          href="/admin/staff-voice"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" /> Back to staff voice
        </Link>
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
      </div>
    );
  }

  const sp = await searchParams;
  const branchId = sp.branchId || undefined;
  const staffRole = sp.role || undefined;
  const page = Math.max(1, Number(sp.page) || 1);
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

  const statusLabel =
    data.survey.status === "PUBLISHED"
      ? "Published"
      : data.survey.status === "CLOSED"
        ? "Closed"
        : "Draft";

  // Paginate submissions for DataTable matching AssessmentResponsesTable
  const totalSubmissions = data.submissions.length;
  const totalPages = Math.max(1, Math.ceil(totalSubmissions / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageSlice = data.submissions.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const tableRows: StaffVoiceSubmissionRow[] = pageSlice.map((sub) => {
    const ratingAnswers = sub.answers.filter((a) => a.question.type === "RATING");
    const textAnswers = sub.answers.filter(
      (a) => a.question.type === "TEXT" && a.textResponse?.trim(),
    );
    return {
      id: sub.id,
      branchName: sub.branch?.name ?? "Unspecified Branch",
      staffRole: sub.staffRole,
      submittedAt: sub.submittedAt,
      ratingSummary: ratingAnswers
        .map((a) => `${a.question.shortLabel || "Q"}: ${a.score}/5`)
        .join(" · "),
      commentPreview: textAnswers[0]?.textResponse ?? null,
      answers: sub.answers.map((a) => ({
        id: a.id,
        label: a.question.shortLabel || a.question.text,
        text: a.question.text,
        type: a.question.type,
        score: a.score,
        textResponse: a.textResponse,
      })),
    };
  });

  function buildPageHref(targetPage: number) {
    const params = new URLSearchParams();
    if (branchId) params.set("branchId", branchId);
    if (staffRole) params.set("role", staffRole);
    if (targetPage !== 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `/admin/staff-voice/${id}?${qs}` : `/admin/staff-voice/${id}`;
  }

  return (
    <div className="space-y-6">
      <Link
        href="/admin/staff-voice"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Back to staff voice
      </Link>

      {/* Persistent header matching Assessments/[id] */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-heading text-2xl font-bold text-foreground">
              {data.survey.title}
            </h1>
            <Badge variant={data.survey.status === "PUBLISHED" ? "default" : "outline"}>
              {statusLabel}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-2">
            <span>
              {data.questions.length} questions · {data.stats.totalSubmissions} responses
            </span>
            <span>· 100% anonymous</span>
            <span>· editable while published</span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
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
      </div>

      {/* Top 4 KPI StatCards matching Assessments/[id] */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Responses"
          value={data.stats.totalSubmissions}
          icon={MessageSquareHeart}
          tone="good"
        />
        <StatCard
          label="Active questions"
          value={data.questions.length}
          icon={ClipboardCheck}
        />
        <StatCard
          label="Branches represented"
          value={data.stats.branchesRepresented}
          icon={Store}
        />
        <StatCard
          label="Written comments"
          value={data.stats.writtenCount}
          icon={MessageSquareText}
        />
      </div>

      {/* Workspace Tabs matching AssessmentWorkspace */}
      <Tabs defaultValue={defaultTab}>
        <TabsList
          variant="line"
          className="w-full justify-start rounded-none border-b border-border bg-transparent p-0"
        >
          <TabsTrigger value="analytics" className="gap-1.5">
            <BarChart3 className="size-4" />
            Analytics &amp; Responses
          </TabsTrigger>
          <TabsTrigger value="questions" className="gap-1.5">
            <ClipboardCheck className="size-4" />
            Questions
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5">
            <Settings2 className="size-4" />
            Settings
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: ANALYTICS & RESPONSES */}
        <TabsContent value="analytics" className="space-y-6 pt-6">
          {/* Filter controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Per-question breakdown and anonymous submissions for this survey.
            </p>
            <form method="GET" className="flex items-center gap-2 flex-wrap">
              <select
                name="branchId"
                defaultValue={branchId ?? ""}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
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
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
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
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-9 text-xs")}
              >
                Filter
              </button>
              {(branchId || staffRole) && (
                <Link
                  href={`/admin/staff-voice/${data.survey.id}`}
                  className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-9 text-xs")}
                >
                  Reset
                </Link>
              )}
            </form>
          </div>

          {/* Per-Question Analytics Cards */}
          <div className="space-y-4">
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
                                  {rating}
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
                      <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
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

          {/* Paginated Responses DataTable matching AssessmentResponsesTable */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="size-4" />
                  Anonymous responses
                </CardTitle>
                <CardDescription className="text-xs">
                  Click any row to inspect the full anonymous submission.
                </CardDescription>
              </div>
              {data.survey.status === "PUBLISHED" && (
                <Badge variant="outline" className="text-xs gap-1.5 py-1">
                  <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Public link active
                </Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {tableRows.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No responses yet. Share the Staff Voice QR code to start collecting feedback.
                </p>
              ) : (
                <>
                  <StaffVoiceResponsesTable submissions={tableRows} />
                  <DataTablePagination
                    page={safePage}
                    totalPages={totalPages}
                    total={totalSubmissions}
                    pageSize={PAGE_SIZE}
                    buildHref={buildPageHref}
                    alwaysShow
                  />
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: QUESTIONS */}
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
    </div>
  );
}
