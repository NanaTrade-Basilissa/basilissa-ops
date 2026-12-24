"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

export function ProfileUpdatesTable({ initialRows }: { initialRows: ProfileUpdateRow[] }) {
  const [rows, setRows] = useState<ProfileUpdateRow[]>(initialRows);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleApprove = async (row: ProfileUpdateRow) => {
    setBusyId(row.id);
    const res = await approveProfileUpdateAction({ requestId: row.id });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "Could not approve request.");
      return;
    }
    setRows((prev) =>
      prev.map((r) => (r.id === row.id ? { ...r, status: "APPROVED" } : r)),
    );
    toast.success(`Approved profile update for ${row.employeeName}.`);
  };

  const handleReject = async (row: ProfileUpdateRow) => {
    const reason = window.prompt(
      `Reason for declining ${row.employeeName}'s profile update (optional):`,
      "",
    );
    if (reason === null) return; // cancelled
    setBusyId(row.id);
    const res = await rejectProfileUpdateAction({
      requestId: row.id,
      reviewNote: reason,
    });
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "Could not decline request.");
      return;
    }
    setRows((prev) =>
      prev.map((r) =>
        r.id === row.id ? { ...r, status: "REJECTED", reviewNote: reason || null } : r,
      ),
    );
    toast.success(`Declined profile update for ${row.employeeName}.`);
  };

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/40 text-left text-xs font-medium text-muted-foreground">
            <th className="px-4 py-3">Employee</th>
            <th className="px-4 py-3">Requested Changes (Current → New)</th>
            <th className="px-4 py-3">Submitted</th>
            <th className="px-4 py-3">Status</th>
            <th className="px-4 py-3 text-right">Actions</th>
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
              <tr key={row.id} className="hover:bg-muted/20 transition-colors">
                <td className="px-4 py-3.5 align-top">
                  <Link
                    href={`/admin/employees/${row.employeeId}`}
                    className="font-semibold text-foreground hover:underline"
                  >
                    {row.employeeName}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">
                    {row.employeeCode}
                  </div>
                </td>
                <td className="px-4 py-3.5 align-top">
                  <div className="space-y-2">
                    {row.changes.map((c) => (
                      <div key={c.label} className="text-xs">
                        <span className="font-semibold text-foreground">{c.label}: </span>
                        {c.isAvatar ? (
                          <span className="inline-flex items-center gap-2 align-middle">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={c.requestedValue}
                              alt="Requested avatar"
                              className="size-10 rounded-full object-cover border border-border"
                            />
                            <a
                              href={c.requestedValue}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary underline"
                            >
                              View photo
                            </a>
                          </span>
                        ) : (
                          <span>
                            <span className="text-muted-foreground line-through">
                              {c.currentValue || "Empty"}
                            </span>
                            {" → "}
                            <span className="font-medium text-foreground">
                              {c.requestedValue || "(Cleared)"}
                            </span>
                          </span>
                        )}
                      </div>
                    ))}
                    {row.reviewNote ? (
                      <p className="text-[11px] text-muted-foreground italic">
                        HR Note: {row.reviewNote}
                      </p>
                    ) : null}
                  </div>
                </td>
                <td className="px-4 py-3.5 align-top text-xs text-muted-foreground whitespace-nowrap">
                  {row.createdAt}
                </td>
                <td className="px-4 py-3.5 align-top">
                  <Badge
                    variant={
                      row.status === "APPROVED"
                        ? "default"
                        : row.status === "REJECTED"
                          ? "destructive"
                          : "secondary"
                    }
                    className={
                      row.status === "APPROVED"
                        ? "bg-emerald-600 hover:bg-emerald-600 text-white"
                        : row.status === "PENDING"
                          ? "bg-amber-100 text-amber-900 border-amber-200"
                          : ""
                    }
                  >
                    {row.status}
                  </Badge>
                </td>
                <td className="px-4 py-3.5 align-top text-right">
                  {row.status === "PENDING" ? (
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === row.id}
                        onClick={() => handleReject(row)}
                        className="h-8 gap-1 text-xs text-destructive hover:text-destructive"
                      >
                        <X className="size-3.5" />
                        Decline
                      </Button>
                      <Button
                        size="sm"
                        disabled={busyId === row.id}
                        onClick={() => handleApprove(row)}
                        className="h-8 gap-1 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        {busyId === row.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Check className="size-3.5" />
                        )}
                        Approve
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {row.reviewedByName ? `by ${row.reviewedByName}` : "Reviewed"}
                    </span>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
