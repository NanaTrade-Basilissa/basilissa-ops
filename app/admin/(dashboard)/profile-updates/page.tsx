import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { UserCheck } from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { requireAuth, can } from "@/lib/modules/identity/server";
import { resolveStorageUrl } from "@/lib/platform/r2";
import {
  ProfileUpdatesTable,
  type ProfileUpdateRow,
} from "@/components/admin/profile-updates-table";

export const metadata: Metadata = { title: "Profile Update Requests" };
export const dynamic = "force-dynamic";

export default async function ProfileUpdatesPage() {
  const actor = await requireAuth();
  if (!can(actor, "employee:read")) {
    redirect("/admin");
  }

  const requests = await prisma.employeeProfileUpdateRequest.findMany({
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      employee: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          avatarUrl: true,
          bankName: true,
          bankBranch: true,
          bankAccountName: true,
          bankAccountNumber: true,
        },
      },
    },
  });

  const rows: ProfileUpdateRow[] = await Promise.all(
    requests.map(async (r) => {
      const changes: ProfileUpdateRow["changes"] = [];
      if (r.requestedFirstName) {
        changes.push({
          label: "First Name",
          currentValue: r.employee.firstName,
          requestedValue: r.requestedFirstName,
        });
      }
      if (r.requestedLastName) {
        changes.push({
          label: "Last Name",
          currentValue: r.employee.lastName,
          requestedValue: r.requestedLastName,
        });
      }
      if (r.requestedEmail !== null) {
        changes.push({
          label: "Email",
          currentValue: r.employee.email ?? "",
          requestedValue: r.requestedEmail,
        });
      }
      if (r.requestedPhone) {
        changes.push({
          label: "Phone Number",
          currentValue: r.employee.phone ?? "",
          requestedValue: r.requestedPhone,
        });
      }
      if (r.requestedAvatarUrl) {
        const [signedCurrent, signedRequested] = await Promise.all([
          r.employee.avatarUrl ? resolveStorageUrl(r.employee.avatarUrl) : Promise.resolve(""),
          resolveStorageUrl(r.requestedAvatarUrl),
        ]);
        changes.push({
          label: "Profile Photo",
          currentValue: signedCurrent,
          requestedValue: signedRequested,
          isAvatar: true,
        });
      }
    if (r.requestedBankName !== null) {
      changes.push({
        label: "Bank Name",
        currentValue: r.employee.bankName ?? "",
        requestedValue: r.requestedBankName,
      });
    }
    if (r.requestedBankAccountName !== null) {
      changes.push({
        label: "Account Name",
        currentValue: r.employee.bankAccountName ?? "",
        requestedValue: r.requestedBankAccountName,
      });
    }
    if (r.requestedBankAccountNumber !== null) {
      changes.push({
        label: "Account Number",
        currentValue: r.employee.bankAccountNumber ?? "",
        requestedValue: r.requestedBankAccountNumber,
      });
    }
    if (r.requestedBankBranch !== null) {
      changes.push({
        label: "Bank Branch",
        currentValue: r.employee.bankBranch ?? "",
        requestedValue: r.requestedBankBranch,
      });
    }

    return {
      id: r.id,
      employeeId: r.employee.id,
      employeeName: `${r.employee.firstName} ${r.employee.lastName}`.trim(),
      employeeCode: r.employee.employeeCode,
      status: r.status,
      createdAt: new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Accra",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(r.createdAt),
      reviewedByName: r.reviewedByName,
      reviewNote: r.reviewNote,
      changes,
    };
  }));

  const pendingCount = rows.filter((r) => r.status === "PENDING").length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 border-b border-border/50 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary/15 text-foreground">
            <UserCheck className="size-5" />
          </div>
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
              Profile Update Requests
            </h1>
            <p className="text-sm text-muted-foreground">
              Review and approve employee self-service requests for name, phone, email, photo, and bank details.
            </p>
          </div>
        </div>
        {pendingCount > 0 ? (
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 border border-amber-200">
            {pendingCount} pending review
          </span>
        ) : null}
      </div>

      <ProfileUpdatesTable initialRows={rows} />
    </div>
  );
}
