"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, ExternalLink, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  approveProfileUpdateAction,
  rejectProfileUpdateAction,
} from "@/lib/modules/employees/profile-updates";

export interface ProfileUpdateRow {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  reviewedByName: string | null;
  reviewNote: string | null;
  changes: Array<{
    label: string;
    currentValue: string;
    requestedValue: string;
    isAvatar?: boolean;
  }>;
}

function StatusBadge({ status }: { status: ProfileUpdateRow["status"] }) {
  return (
    <Badge
      variant={
        status === "APPROVED"
          ? "default"
          : status === "REJECTED"
            ? "destructive"
            : "secondary"
      }
      className={
        status === "APPROVED"
          ? "bg-emerald-600 hover:bg-emerald-600 text-white"
          : status === "PENDING"
            ? "bg-amber-100 text-amber-900 border-amber-200"
            : ""
      }
    >
      {status}
    </Badge>
  );
}

export function ProfileUpdatesTable({ initialRows }: { initialRows: ProfileUpdateRow[] }) {
  const [rows, setRows] = useState<ProfileUpdateRow[]>(initialRows);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [busyAction, setBusyAction] = useState<"approve" | "reject" | null>(null);

  const selectedRow = rows.find((r) => r.id === selectedId) ?? null;

  const openDetails = (row: ProfileUpdateRow) => {
    setSelectedId(row.id);
    setReviewNote(row.reviewNote ?? "");
  };

  const closeDetails = () => {
    if (busyAction) return;
    setSelectedId(null);
    setReviewNote("");
  };

  const handleApprove = async () => {
    if (!selectedRow) return;
    setBusyAction("approve");
    const res = await approveProfileUpdateAction({ requestId: selectedRow.id });
    setBusyAction(null);
    if (!res.ok) {
      toast.error(res.error || "Could not approve request.");
      return;
    }
    setRows((prev) =>
      prev.map((r) => (r.id === selectedRow.id ? { ...r, status: "APPROVED" } : r)),
    );
    toast.success(`Approved profile update for ${selectedRow.employeeName}.`);
    setSelectedId(null);
    setReviewNote("");
  };

  const handleReject = async () => {
    if (!selectedRow) return;
    setBusyAction("reject");
    const res = await rejectProfileUpdateAction({
      requestId: selectedRow.id,
      reviewNote: reviewNote.trim(),
    });
    setBusyAction(null);
    if (!res.ok) {
      toast.error(res.error || "Could not decline request.");
      return;
    }
    const trimmed = reviewNote.trim() || null;
    setRows((prev) =>
      prev.map((r) =>
        r.id === selectedRow.id ? { ...r, status: "REJECTED", reviewNote: trimmed } : r,
      ),
    );
    toast.success(`Declined profile update for ${selectedRow.employeeName}.`);
    setSelectedId(null);
    setReviewNote("");
  };

  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-xs font-medium text-muted-foreground">
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Requested Update</th>
              <th className="px-4 py-3">Submitted</th>
              <th className="px-4 py-3">Status</th>
              <th className="w-10 px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No profile update requests yet.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => openDetails(row)}
                  className="cursor-pointer hover:bg-muted/35 transition-colors"
                >
                  <td className="px-4 py-3.5 align-middle">
                    <div className="font-semibold text-foreground">{row.employeeName}</div>
                    <div className="font-mono text-xs text-muted-foreground">
                      {row.employeeCode}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 align-middle">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.changes.map((c) => (
                        <span
                          key={c.label}
                          className="inline-flex items-center rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground"
                        >
                          {c.label}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 align-middle text-xs text-muted-foreground whitespace-nowrap">
                    {row.createdAt}
                  </td>
                  <td className="px-4 py-3.5 align-middle">
                    <StatusBadge status={row.status} />
                  </td>
                  <td className="px-4 py-3.5 align-middle text-right text-muted-foreground">
                    <ChevronRight className="ml-auto size-4" />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Detailed Old vs. New Review Dialog */}
      <Dialog open={Boolean(selectedRow)} onOpenChange={(open) => !open && closeDetails()}>
        <DialogContent className="sm:max-w-xl">
          {selectedRow && (
            <>
              <DialogHeader>
                <div className="flex items-center justify-between gap-3 pr-6">
                  <div>
                    <DialogTitle className="text-base font-bold">
                      {selectedRow.employeeName}
                    </DialogTitle>
                    <DialogDescription className="mt-0.5 flex items-center gap-2 text-xs">
                      <span className="font-mono">{selectedRow.employeeCode}</span>
                      <span>·</span>
                      <span>Submitted {selectedRow.createdAt}</span>
                      <span>·</span>
                      <Link
                        href={`/admin/employees/${selectedRow.employeeId}`}
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        View profile
                        <ExternalLink className="size-3" />
                      </Link>
                    </DialogDescription>
                  </div>
                  <StatusBadge status={selectedRow.status} />
                </div>
              </DialogHeader>

              <div className="max-h-[60vh] space-y-3 overflow-y-auto py-2">
                {selectedRow.changes.map((c) => (
                  <div
                    key={c.label}
                    className="rounded-lg border border-border bg-muted/20 p-3"
                  >
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {c.label}
                    </div>

                    {c.isAvatar ? (
                      <div className="flex items-center gap-4">
                        <div className="flex flex-col items-center gap-1">
                          <span className="text-[11px] text-muted-foreground">Current</span>
                          {c.currentValue && c.currentValue !== "None" ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={c.currentValue}
                              alt="Current avatar"
                              className="size-16 rounded-full border border-border object-cover"
                            />
                          ) : (
                            <div className="flex size-16 items-center justify-center rounded-full border border-dashed border-border bg-muted text-xs text-muted-foreground">
                              None
                            </div>
                          )}
                        </div>
                        <ArrowRight className="size-4 text-muted-foreground" />
                        <div className="flex flex-col items-center gap-1">
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            New Photo
                          </span>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={c.requestedValue}
                            alt="Requested avatar"
                            className="size-16 rounded-full border-2 border-emerald-500 object-cover"
                          />
                        </div>
                        <a
                          href={c.requestedValue}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Open full size
                          <ExternalLink className="size-3" />
                        </a>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="rounded-md border border-border bg-background px-3 py-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Current
                          </div>
                          <div className="mt-0.5 break-words text-sm text-muted-foreground line-through">
                            {c.currentValue || "Empty"}
                          </div>
                        </div>
                        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                            Requested
                          </div>
                          <div className="mt-0.5 break-words text-sm font-semibold text-foreground">
                            {c.requestedValue || "(Cleared)"}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {selectedRow.status === "PENDING" ? (
                  <div className="pt-1">
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      HR Note / Decline Reason (optional)
                    </label>
                    <Input
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Add a note for the employee if declining..."
                      disabled={Boolean(busyAction)}
                    />
                  </div>
                ) : (
                  <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                    {selectedRow.reviewedByName
                      ? `Reviewed by ${selectedRow.reviewedByName}`
                      : "Reviewed"}
                    {selectedRow.reviewNote ? ` — "${selectedRow.reviewNote}"` : ""}
                  </div>
                )}
              </div>

              {selectedRow.status === "PENDING" && (
                <DialogFooter className="gap-2 sm:gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={Boolean(busyAction)}
                    onClick={handleReject}
                    className="gap-1.5 text-destructive hover:text-destructive"
                  >
                    {busyAction === "reject" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <X className="size-4" />
                    )}
                    Decline
                  </Button>
                  <Button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={handleApprove}
                    className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    {busyAction === "approve" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Check className="size-4" />
                    )}
                    Approve Changes
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
