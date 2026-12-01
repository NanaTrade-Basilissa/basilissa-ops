import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Lock, MessageSquareHeart } from "lucide-react";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  canAccessStaffVoiceSection,
  listStaffVoiceSurveys,
} from "@/lib/modules/staff-voice/server";
import { DISPLAY_TIMEZONE } from "@/lib/platform/constants";
import { PageHeader, PageShell } from "@/components/admin/page-shell";
import { StaffVoiceCreateDialog } from "@/components/admin/staff-voice-create-dialog";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Staff Voice — Employee Feedback Surveys",
};
export const dynamic = "force-dynamic";

function formatShortDate(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: DISPLAY_TIMEZONE,
  }).format(d);
}

function statusBadge(status: "DRAFT" | "PUBLISHED" | "CLOSED") {
  if (status === "PUBLISHED") {
    return (
      <Badge
        variant="outline"
        className="border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px]"
      >
        Published
      </Badge>
    );
  }
  if (status === "CLOSED") {
    return (
      <Badge variant="secondary" className="text-[11px]">
        Closed
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="border-amber-500/30 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 text-[11px]"
    >
      Draft
    </Badge>
  );
}

export default async function AdminStaffVoiceListPage() {
  const actor = await requirePermission("admin:access");
  const canAccess = await canAccessStaffVoiceSection(actor);

  if (!canAccess) {
    return (
      <PageShell>
        <PageHeader
          title="Staff Voice"
          description="Confidential anonymous employee feedback surveys."
        />
        <Card className="max-w-lg">
          <CardContent className="p-8 text-center space-y-3">
            <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Lock className="size-5" />
            </div>
            <h2 className="text-base font-semibold text-foreground">Restricted Access</h2>
            <p className="text-xs text-muted-foreground">
              Staff Voice is restricted to explicitly authorized leadership accounts.
            </p>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const surveys = await listStaffVoiceSurveys(actor);

  return (
    <PageShell>
      <PageHeader
        title="Staff Voice"
        description="Create anonymous employee feedback surveys, manage questions, and inspect per-question analytics."
        actions={<StaffVoiceCreateDialog />}
      />

      {surveys.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-muted text-primary">
              <MessageSquareHeart className="size-5" />
            </div>
            <p className="text-sm font-semibold text-foreground">No employee feedback surveys yet</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Create your first anonymous survey to start collecting honest feedback from staff.
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground">
                  <th className="px-4 py-3">Survey</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Questions</th>
                  <th className="px-4 py-3 text-right">Responses</th>
                  <th className="px-4 py-3 text-right">Viewers</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {surveys.map((s) => (
                  <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3.5">
                      <Link
                        href={`/admin/staff-voice/${s.id}`}
                        className="font-semibold text-foreground hover:text-primary transition-colors"
                      >
                        {s.title}
                      </Link>
                      <p className="text-[11px] text-muted-foreground font-mono mt-0.5">
                        /staff-voice/{s.slug}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">{statusBadge(s.status)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-xs font-medium">
                      {s._count.questions}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-xs font-semibold">
                      {s._count.submissions}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-xs text-muted-foreground">
                      {s._count.viewers > 0 ? s._count.viewers : "Super Admin"}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                      {formatShortDate(s.createdAt)}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <Link
                        href={`/admin/staff-voice/${s.id}`}
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                          "h-8 gap-1 text-xs",
                        )}
                      >
                        Open <ArrowRight className="size-3.5" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </PageShell>
  );
}
