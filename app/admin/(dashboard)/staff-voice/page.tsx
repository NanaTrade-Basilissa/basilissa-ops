import type { Metadata } from "next";
import { Suspense } from "react";
import { Lock, MessageSquareHeart } from "lucide-react";
import type { EmployeeFeedbackSurveyStatus } from "@prisma/client";
import { requirePermission } from "@/lib/modules/identity/server";
import {
  canAccessStaffVoiceSection,
  listStaffVoiceSurveysPaginated,
} from "@/lib/modules/staff-voice/server";
import { StaffVoiceCreateDialog } from "@/components/admin/staff-voice-create-dialog";
import { StaffVoiceSurveysTable } from "@/components/admin/staff-voice-surveys-table";
import { PageHeader, PageShell } from "@/components/admin/page-shell";
import { TestFilters } from "@/components/admin/test-filters";
import { DataTablePagination } from "@/components/admin/data-table-pagination";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Staff Voice" };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const ALLOWED_PAGE_SIZES = new Set([10, 20, 50]);

export default async function AdminStaffVoiceListPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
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

  const rawParams = await searchParams;
  const page = Number(first(rawParams.page)) || 1;
  const rawPageSize = Number(first(rawParams.pageSize)) || 20;
  const requestedPageSize = ALLOWED_PAGE_SIZES.has(rawPageSize) ? rawPageSize : 20;
  const search = first(rawParams.search) || undefined;
  const status = (first(rawParams.status) as EmployeeFeedbackSurveyStatus) || undefined;

  const { surveys, total, totalPages, pageSize } = await listStaffVoiceSurveysPaginated(actor, {
    search,
    status,
    page,
    pageSize: requestedPageSize,
  });

  function buildUrl(targetPage: number, targetSize: number) {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    if (targetSize !== 20) params.set("pageSize", String(targetSize));
    if (targetPage !== 1) params.set("page", String(targetPage));
    const qs = params.toString();
    return qs ? `/admin/staff-voice?${qs}` : "/admin/staff-voice";
  }

  const hasFilters = Boolean(search || status);

  return (
    <PageShell>
      <PageHeader
        title="Staff Voice"
        description="Anonymous employee feedback surveys and responses."
        actions={<StaffVoiceCreateDialog />}
      />

      <div className="space-y-3">
        <Suspense fallback={<div className="h-9" />}>
          <TestFilters searchPlaceholder="Search survey title..." />
        </Suspense>

        {surveys.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquareHeart />
              </EmptyMedia>
              <EmptyTitle>{hasFilters ? "No surveys found" : "Nothing here yet"}</EmptyTitle>
              <EmptyDescription className="text-xs">
                {hasFilters
                  ? "Try adjusting your search or filter criteria."
                  : "Create an employee feedback survey to get started."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <StaffVoiceSurveysTable surveys={surveys} />
            <DataTablePagination
              page={page}
              totalPages={totalPages}
              total={total}
              pageSize={pageSize}
              buildHref={(p) => buildUrl(p, pageSize)}
              buildPageSizeHref={(size) => buildUrl(1, size)}
              alwaysShow
            />
          </>
        )}
      </div>
    </PageShell>
  );
}
