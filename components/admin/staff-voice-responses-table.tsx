"use client";

import { useState } from "react";
import { createColumnHelper } from "@tanstack/react-table";
import { Eye } from "lucide-react";
import { DataTable, dataTableFeatures } from "@/components/admin/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatAccraDateTime } from "@/lib/platform/date";

export type StaffVoiceSubmissionRow = {
  id: string;
  branchName: string;
  staffRole: string;
  submittedAt: Date;
  ratingSummary: string;
  commentPreview: string | null;
  answers: Array<{
    id: string;
    label: string;
    text: string;
    type: "RATING" | "TEXT";
    score: number | null;
    textResponse: string | null;
  }>;
};

const columnHelper = createColumnHelper<typeof dataTableFeatures, StaffVoiceSubmissionRow>();

export function StaffVoiceResponsesTable({
  submissions,
}: {
  submissions: StaffVoiceSubmissionRow[];
}) {
  const [selected, setSelected] = useState<StaffVoiceSubmissionRow | null>(null);

  const columns = columnHelper.columns([
    columnHelper.accessor("branchName", {
      header: "Branch",
      cell: (info) => <span className="font-medium text-foreground">{info.getValue()}</span>,
    }),
    columnHelper.accessor("staffRole", {
      header: "Role",
      cell: (info) => <Badge variant="secondary" className="text-xs font-normal">{info.getValue()}</Badge>,
    }),
    columnHelper.accessor("ratingSummary", {
      header: "Ratings",
      cell: (info) => (
        <span className="text-xs text-muted-foreground tabular-nums">{info.getValue() || "—"}</span>
      ),
    }),
    columnHelper.accessor("commentPreview", {
      header: "Written feedback",
      cell: (info) => {
        const val = info.getValue();
        return val ? (
          <span className="text-xs text-foreground line-clamp-1 max-w-xs block">{val}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    }),
    columnHelper.accessor("submittedAt", {
      header: "Submitted",
      cell: (info) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {formatAccraDateTime(info.getValue())}
        </span>
      ),
    }),
    columnHelper.display({
      id: "actions",
      header: "",
      cell: ({ row }) => (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 text-xs"
          onClick={(e) => {
            e.stopPropagation();
            setSelected(row.original);
          }}
        >
          <Eye className="size-3.5" />
          View
        </Button>
      ),
    }),
  ]);

  return (
    <>
      <DataTable
        columns={columns}
        data={submissions}
        onRowClick={(row) => setSelected(row)}
      />

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>Anonymous Response</DialogTitle>
                <DialogDescription>
                  {selected.branchName} · {selected.staffRole} ·{" "}
                  {formatAccraDateTime(selected.submittedAt)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 pt-2">
                {selected.answers.map((ans) => (
                  <div
                    key={ans.id}
                    className="rounded-lg border border-border bg-muted/20 p-3 space-y-1"
                  >
                    <p className="text-xs font-semibold text-foreground">{ans.text}</p>
                    {ans.type === "RATING" ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Rating: <strong className="text-foreground">{ans.score ?? "—"} / 5</strong>
                      </p>
                    ) : (
                      <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                        {ans.textResponse || "—"}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
