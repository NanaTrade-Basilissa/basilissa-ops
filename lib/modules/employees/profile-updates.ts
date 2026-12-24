"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/platform/prisma";
import {
  requireAuth,
  requireMfaIfNeeded,
  can,
  auditActorFrom,
} from "@/lib/modules/identity/server";
import { recordAudit } from "@/lib/platform/audit";
import { updateOdooEmployee } from "@/lib/modules/odoo/client";
import { scoped } from "@/lib/platform/logger";

const log = scoped("hr-profile-updates");

export async function approveProfileUpdateAction(input: {
  requestId: string;
  reviewNote?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await requireAuth();
    await requireMfaIfNeeded(actor);
    if (!can(actor, "employee:write")) {
      return { ok: false, error: "You do not have permission to approve profile updates." };
    }

    const reqRow = await prisma.employeeProfileUpdateRequest.findUnique({
      where: { id: input.requestId },
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            avatarUrl: true,
            bankName: true,
            bankBranch: true,
            bankAccountName: true,
            bankAccountNumber: true,
            odooEmployeeId: true,
          },
        },
      },
    });

    if (!reqRow) {
      return { ok: false, error: "Profile update request not found." };
    }
    if (reqRow.status !== "PENDING") {
      return { ok: false, error: `This request was already ${reqRow.status.toLowerCase()}.` };
    }

    // Check duplicate phone number before approving a phone change
    if (reqRow.requestedPhone) {
      const conflict = await prisma.employee.findFirst({
        where: {
          phone: reqRow.requestedPhone,
          id: { not: reqRow.employeeId },
        },
        select: { id: true, firstName: true, lastName: true, employeeCode: true },
      });
      if (conflict) {
        return {
          ok: false,
          error: `Phone number ${reqRow.requestedPhone} is already assigned to ${conflict.firstName} ${conflict.lastName} (${conflict.employeeCode}).`,
        };
      }
    }

    const updateData: Record<string, string | null> = {};
    if (reqRow.requestedFirstName) updateData.firstName = reqRow.requestedFirstName;
    if (reqRow.requestedLastName) updateData.lastName = reqRow.requestedLastName;
    if (reqRow.requestedEmail !== null) updateData.email = reqRow.requestedEmail || null;
    if (reqRow.requestedPhone) updateData.phone = reqRow.requestedPhone;
    if (reqRow.requestedAvatarUrl) updateData.avatarUrl = reqRow.requestedAvatarUrl;
    if (reqRow.requestedBankName !== null) updateData.bankName = reqRow.requestedBankName || null;
    if (reqRow.requestedBankBranch !== null) updateData.bankBranch = reqRow.requestedBankBranch || null;
    if (reqRow.requestedBankAccountName !== null) updateData.bankAccountName = reqRow.requestedBankAccountName || null;
    if (reqRow.requestedBankAccountNumber !== null) updateData.bankAccountNumber = reqRow.requestedBankAccountNumber || null;

    const updatedEmployee = await prisma.$transaction(async (tx) => {
      const emp = await tx.employee.update({
        where: { id: reqRow.employeeId },
        data: updateData,
      });

      await tx.employeeProfileUpdateRequest.update({
        where: { id: reqRow.id },
        data: {
          status: "APPROVED",
          reviewedById: actor.userId,
          reviewedByName: actor.name || actor.email || "HR",
          reviewedAt: new Date(),
          reviewNote: input.reviewNote?.trim() || null,
        },
      });

      await tx.notification.create({
        data: {
          employeeId: reqRow.employeeId,
          kind: "ANNOUNCEMENT",
          title: "Profile Update Approved",
          body: "HR has approved your profile update request. Your new details are now active.",
        },
      });

      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "employee.profile_update.approved",
          entityType: "Employee",
          entityId: reqRow.employeeId,
          before: {
            firstName: reqRow.employee.firstName,
            lastName: reqRow.employee.lastName,
            email: reqRow.employee.email,
            phone: reqRow.employee.phone,
            bankName: reqRow.employee.bankName,
            bankAccountNumber: reqRow.employee.bankAccountNumber,
          },
          after: updateData,
          metadata: { requestId: reqRow.id },
        },
        tx,
      );

      return emp;
    });

    // Best-effort sync to Odoo when linked
    const numericOdooId = reqRow.employee.odooEmployeeId ? Number(reqRow.employee.odooEmployeeId) : NaN;
    if (Number.isFinite(numericOdooId)) {
      try {
        await updateOdooEmployee(numericOdooId, {
          name: `${updatedEmployee.firstName} ${updatedEmployee.lastName}`.trim(),
          work_email: updatedEmployee.email ?? undefined,
          work_phone: updatedEmployee.phone ?? undefined,
        });
      } catch (odooErr) {
        log.warn("Best-effort Odoo sync failed after HR approved profile update", {
          employeeId: reqRow.employeeId,
          odooErr,
        });
      }
    }

    revalidatePath("/admin/profile-updates");
    revalidatePath(`/admin/employees/${reqRow.employeeId}`);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to approve profile update.",
    };
  }
}

export async function rejectProfileUpdateAction(input: {
  requestId: string;
  reviewNote?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await requireAuth();
    await requireMfaIfNeeded(actor);
    if (!can(actor, "employee:write")) {
      return { ok: false, error: "You do not have permission to decline profile updates." };
    }

    const reqRow = await prisma.employeeProfileUpdateRequest.findUnique({
      where: { id: input.requestId },
    });
    if (!reqRow) {
      return { ok: false, error: "Profile update request not found." };
    }
    if (reqRow.status !== "PENDING") {
      return { ok: false, error: `This request was already ${reqRow.status.toLowerCase()}.` };
    }

    const reason = input.reviewNote?.trim() || "Please check your details and submit again.";

    await prisma.$transaction(async (tx) => {
      await tx.employeeProfileUpdateRequest.update({
        where: { id: reqRow.id },
        data: {
          status: "REJECTED",
          reviewedById: actor.userId,
          reviewedByName: actor.name || actor.email || "HR",
          reviewedAt: new Date(),
          reviewNote: reason,
        },
      });

      await tx.notification.create({
        data: {
          employeeId: reqRow.employeeId,
          kind: "ANNOUNCEMENT",
          title: "Profile Update Declined",
          body: `HR could not approve your profile update: ${reason}`,
        },
      });

      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "employee.profile_update.rejected",
          entityType: "Employee",
          entityId: reqRow.employeeId,
          metadata: { requestId: reqRow.id, reviewNote: reason },
        },
        tx,
      );
    });

    revalidatePath("/admin/profile-updates");
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to decline profile update.",
    };
  }
}
