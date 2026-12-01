"use client";

import { createColumnHelper } from "@tanstack/react-table";
import type { EmployeeFeedbackSurveyStatus } from "@prisma/client";
import { DataTable, dataTableFeatures } from "@/components/admin/data-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { formatAccraDateTime } from "@/lib/platform/date";

export type StaffVoiceSurveyRow = {
  id: string;
  title: string;
  slug: string;
  status: EmployeeFeedbackSurveyStatus;
  createdAt: Date;
  _count: { questions: number; submissions: number; viewers: number };
};

const STATUS_LABEL: Record<EmployeeFeedbackSurveyStatus, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  CLOSED: "Closed",
};

const columnHelper = createColumnHelper<typeof dataTableFeatures, StaffVoiceSurveyRow>();

const columns = columnHelper.columns([
  columnHelper.accessor("title", {
    header: "Title",
    cell: (info) => <span className="font-medium text-foreground">{info.getValue()}</span>,
  }),
  columnHelper.accessor("status", {
    header: "Status",
    cell: (info) => {
      const s = info.getValue();
      const tone = s === "PUBLISHED" ? "good" : s === "DRAFT" ? "warning" : "neutral";
      return <StatusBadge tone={tone}>{STATUS_LABEL[s]}</StatusBadge>;
    },
  }),
  columnHelper.accessor((row) => row._count.questions, {
    id: "questions",
    header: "Questions",
    cell: (info) => <span className="text-sm">{info.getValue()}</span>,
  }),
  columnHelper.accessor((row) => row._count.submissions, {
    id: "submissions",
    header: "Responses",
    cell: (info) => <span className="text-sm">{info.getValue()}</span>,
  }),
  columnHelper.accessor((row) => row._count.viewers, {
    id: "viewers",
    header: "Visible to",
    cell: (info) => {
      const count = info.getValue();
      return (
        <span className="text-sm text-muted-foreground">
          {count > 0 ? `${count} authorized ${count === 1 ? "user" : "users"}` : "Super Admin only"}
        </span>
      );
    },
  }),
  columnHelper.accessor("createdAt", {
    header: "Created",
    cell: (info) => (
      <span className="text-sm text-muted-foreground">{formatAccraDateTime(info.getValue())}</span>
    ),
  }),
]);

export function StaffVoiceSurveysTable({ surveys }: { surveys: StaffVoiceSurveyRow[] }) {
  return (
    <DataTable
      columns={columns}
      data={surveys}
      getRowHref={(row) => `/admin/staff-voice/${row.id}`}
    />
  );
}
