import type { Metadata } from "next";
import Link from "next/link";
import {
  MessageSquareHeart,
  Star,
  AlertTriangle,
  Store,
  Lock,
  MessageSquareText,
  ClipboardCheck,
  Users,
} from "lucide-react";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  getStaffVoiceAccess,
  getStaffVoiceDashboardData,
} from "@/lib/modules/staff-voice/server";
import { getEnv } from "@/lib/platform/env";
import { DISPLAY_TIMEZONE } from "@/lib/platform/constants";
import { PageHeader, PageShell } from "@/components/admin/page-shell";
import { StatCard } from "@/components/admin/stat-card";
import { StaffVoiceQrButton } from "@/components/admin/staff-voice-qr-button";
import { StaffVoiceViewersDialog } from "@/components/admin/staff-voice-viewers-dialog";
import { StaffVoiceQuestionsBuilder } from "@/components/admin/staff-voice-questions-builder";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Basilissa Staff Voice — Anonymous Employee Feedback",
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

export default async function AdminStaffVoicePage({
  searchParams,
}: {
  searchParams: Promise<{ branchId?: string; role?: string }>;
}) {
  const actor = await requirePermission("admin:access");
  const access = await getStaffVoiceAccess(actor);

  if (!access.canViewResponses) {
    return (
      <PageShell>
        <PageHeader
          title="Basilissa Staff Voice"
          description="Confidential anonymous employee feedback."
        />
        <Card className="max-w-lg">
          <CardContent className="p-8 text-center space-y-3">
            <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Lock className="size-5" />
            </div>
            <h2 className="text-base font-semibold text-foreground">Restricted Access</h2>
            <p className="text-xs text-muted-foreground">
              Staff Voice responses are restricted to explicitly authorized leadership accounts.
              Please contact the CEO or a Super Admin if you need access.
            </p>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const sp = await searchParams;
  const branchId = sp.branchId || undefined;
  const staffRole = sp.role || undefined;

  const data = await getStaffVoiceDashboardData({ branchId, staffRole });
  const staffVoiceUrl = `${getEnv().NEXT_PUBLIC_APP_URL}/staff-voice`;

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
      <PageHeader
        title="Basilissa Staff Voice"
        description="100% anonymous employee feedback. Only authorized viewers can see these responses."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <StaffVoiceQrButton staffVoiceUrl={staffVoiceUrl} />
            {access.canManageViewers && (
              <StaffVoiceViewersDialog
                users={userOptions}
                initialViewerIds={data.viewerUserIds}
              />
            )}
          </div>
        }
      />

      {/* Workspace Tabs matching Assessments & Aptitude Tests */}
      <Tabs defaultValue="responses">
        <TabsList
          variant="line"
          className="w-full justify-start rounded-none border-b border-border bg-transparent p-0"
        >
          <TabsTrigger value="responses" className="gap-1.5">
            <Users className="size-4" />
            Responses ({data.stats.totalSubmissions})
          </TabsTrigger>
          <TabsTrigger value="questions" className="gap-1.5">
            <ClipboardCheck className="size-4" />
            Questions ({data.questions.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="responses" className="space-y-6 pt-6">
          {/* Executive KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        <StatCard
          label="Total Responses"
          value={String(data.stats.totalSubmissions)}
          subtext="100% anonymous submissions"
          icon={MessageSquareHeart}
          tone="info"
        />
        <StatCard
          label="Overall Score"
          value={data.stats.totalSubmissions > 0 ? `${data.stats.overallAvg} / 5` : "—"}
          subtext="Average across all 5 rating topics"
          icon={Star}
          tone={data.stats.overallAvg >= 3.5 ? "good" : data.stats.totalSubmissions > 0 ? "critical" : "default"}
        />
        <StatCard
          label="Lowest-Scoring Area"
          value={data.stats.lowestArea ? data.stats.lowestArea.label : "—"}
          subtext={
            data.stats.lowestArea
              ? `${data.stats.lowestArea.avg} / 5 average`
              : "Awaiting responses"
          }
          icon={AlertTriangle}
          tone={data.stats.lowestArea && data.stats.lowestArea.avg < 3 ? "critical" : "brand"}
        />
        <StatCard
          label="Written Comments"
          value={String(data.stats.complaintsCount)}
          subtext={`Across ${data.stats.branchesRepresented} ${data.stats.branchesRepresented === 1 ? "branch" : "branches"}`}
          icon={MessageSquareText}
          tone="default"
        />
      </div>

      {/* Category Breakdown + Branch Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <Card className="lg:col-span-7">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Topic Scores (1–5)</CardTitle>
            <CardDescription className="text-xs">
              Average staff rating per topic across filtered responses.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3.5 pt-0 pb-5">
            {data.questionStats.map((q) => {
              const pct = Math.round((q.avg / 5) * 100);
              return (
                <div key={q.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-foreground">{q.label}</span>
                    <span className="tabular-nums font-semibold text-foreground shrink-0">
                      {q.count > 0 ? `${q.avg} / 5` : "—"}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        q.avg >= 4
                          ? "bg-emerald-500"
                          : q.avg >= 3
                            ? "bg-amber-500"
                            : "bg-destructive",
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Store className="size-4 text-primary" />
              By Branch
            </CardTitle>
            <CardDescription className="text-xs">
              Click a branch to filter responses below.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0 pb-5">
            {data.branchStats.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                No responses yet. Share the Staff Voice QR code to start collecting feedback.
              </p>
            ) : (
              <div className="divide-y divide-border/40">
                {data.branchStats.map((b) => (
                  <Link
                    key={b.id}
                    href={
                      b.id === "unspecified"
                        ? "/admin/staff-voice"
                        : `/admin/staff-voice?branchId=${b.id}${staffRole ? `&role=${encodeURIComponent(staffRole)}` : ""}`
                    }
                    className="flex items-center justify-between py-2.5 px-2 -mx-2 rounded-md hover:bg-muted/40 transition-colors text-xs"
                  >
                    <span className="font-medium text-foreground truncate">{b.name}</span>
                    <span className="tabular-nums text-muted-foreground shrink-0">
                      <strong className="text-foreground">{b.avg}</strong>/5 · {b.count}{" "}
                      {b.count === 1 ? "reply" : "replies"}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar + Anonymous Responses Feed */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4">
          <div>
            <CardTitle className="text-base font-semibold">Anonymous Responses</CardTitle>
            <CardDescription className="text-xs">
              Filter by branch or role. No staff names or identities are stored.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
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
                Filter
              </button>
              {(branchId || staffRole) && (
                <Link
                  href="/admin/staff-voice"
                  className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 text-xs")}
                >
                  Reset
                </Link>
              )}
            </form>
          </div>
        </CardHeader>

        <CardContent className="pt-0 pb-5">
          {data.submissions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 bg-muted/20 py-12 px-4 text-center space-y-2">
              <p className="text-sm font-semibold text-foreground">No responses yet</p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                Click <strong>Staff Voice QR</strong> above to share the link or print the QR code
                for your team.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {data.submissions.map((sub) => {
                const ratingAnswers = sub.answers.filter((a) => a.question.type === "RATING");
                const textAnswers = sub.answers.filter(
                  (a) => a.question.type === "TEXT" && a.textResponse?.trim(),
                );

                return (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-border bg-card p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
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
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-xs font-bold tabular-nums",
                          sub.overallScore >= 4
                            ? "border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : sub.overallScore >= 3
                              ? "border-amber-500/30 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                              : "border-destructive/30 bg-destructive/10 text-destructive",
                        )}
                      >
                        {sub.overallScore.toFixed(1)} / 5
                      </Badge>
                    </div>

                    {/* Rating chips */}
                    <div className="flex flex-wrap gap-2">
                      {ratingAnswers.map((a) => (
                        <div
                          key={a.id}
                          className="rounded-lg bg-muted/50 px-2.5 py-1 text-[11px] flex items-center gap-1.5"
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

                    {/* Written answers */}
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

        <TabsContent value="questions" className="space-y-6 pt-6">
          <StaffVoiceQuestionsBuilder
            questions={data.allQuestions.map((q) => ({
              id: q.id,
              text: q.text,
              shortLabel: q.shortLabel,
              type: q.type,
              order: q.order,
              isRequired: q.isRequired,
              isActive: q.isActive,
            }))}
            editable={access.canManageViewers}
          />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
