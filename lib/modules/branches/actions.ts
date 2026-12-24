"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import {
  requireAuth,
  requireMfaIfNeeded,
  can,
  auditActorFrom,
  requireBranchPermission,
} from "@/lib/modules/identity/server";
import { auditSnapshot, recordAudit } from "@/lib/platform/audit";
import {
  listConfigurableRecipientsForBranch,
  saveBranchFeedbackRecipients,
  type SaveRecipientInput,
} from "@/lib/modules/feedback/server";
import type { ConfigurableRecipient } from "@/lib/modules/feedback/constants";
import { branchInputSchema, branchGeofenceUpdateSchema } from "./validation";
import { parseBranchWifiBssids } from "@/lib/modules/attendance/wifi-vouch";
import { fieldErrorsFrom, type FormState } from "@/lib/platform/forms";

export type BranchFormState = FormState;

const AUDITED_FIELDS = [
  "name",
  "slug",
  "location",
  "isActive",
  "latitude",
  "longitude",
  "geofenceRadiusMeters",
  "geofenceEnabled",
  "wifiBssids",
] as const;

function parseCoord(val: FormDataEntryValue | null): number | null {
  if (!val || typeof val !== "string" || !val.trim()) return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function parseBranchForm(formData: FormData) {
  const rawRadius = formData.get("geofenceRadiusMeters");
  const radius = rawRadius ? Number(rawRadius) : 150;

  return branchInputSchema.safeParse({
    name: formData.get("name"),
    slug: formData.get("slug"),
    location: formData.get("location"),
    isActive: formData.get("isActive") === "on",
    latitude: parseCoord(formData.get("latitude")),
    longitude: parseCoord(formData.get("longitude")),
    geofenceRadiusMeters: Number.isFinite(radius) && radius > 0 ? radius : 150,
    geofenceEnabled: formData.get("geofenceEnabled") === "on",
  });
}

export async function createBranch(
  _prevState: BranchFormState,
  formData: FormData,
): Promise<BranchFormState> {
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "branch:write")) {
    return { error: "You do not have permission to create branches." };
  }

  const parsed = parseBranchForm(formData);
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  try {
    // One transaction: the branch and the record of who created it commit
    // together, or neither does.
    await prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({ data: parsed.data });
      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "branch.created",
          entityType: "Branch",
          entityId: branch.id,
          after: auditSnapshot(branch, AUDITED_FIELDS),
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A branch with that slug already exists.", fieldErrors: { slug: "Already in use" } };
    }
    throw error;
  }

  revalidatePath("/admin/branches");
  revalidatePath("/admin");
  return { success: true };
}

export async function updateBranch(
  branchId: string,
  _prevState: BranchFormState,
  formData: FormData,
): Promise<BranchFormState> {
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "branch:write", { branchId })) {
    return { error: "You do not have permission to update this branch." };
  }

  const parsed = parseBranchForm(formData);
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
      const after = await tx.branch.update({ where: { id: branchId }, data: parsed.data });
      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "branch.updated",
          entityType: "Branch",
          entityId: branchId,
          before: auditSnapshot(before, AUDITED_FIELDS),
          after: auditSnapshot(after, AUDITED_FIELDS),
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { error: "A branch with that slug already exists.", fieldErrors: { slug: "Already in use" } };
    }
    throw error;
  }

  revalidatePath("/admin/branches");
  revalidatePath(`/admin/branches/${branchId}`);
  revalidatePath(`/admin/branches/${branchId}/settings`);
  revalidatePath("/admin");
  return { success: true };
}

export async function toggleBranchActive(formData: FormData): Promise<void> {
  const id = String(formData.get("id"));
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "branch:write", { branchId: id })) {
    throw new Error("Unauthorized to modify branch");
  }

  const nextIsActive = formData.get("nextIsActive") === "true";

  await prisma.$transaction(async (tx) => {
    const before = await tx.branch.findUniqueOrThrow({ where: { id } });
    await tx.branch.update({ where: { id }, data: { isActive: nextIsActive } });
    await recordAudit(
      {
        actor: auditActorFrom(actor),
        // Distinct verbs rather than one "branch.updated": deactivating a
        // branch stops it accepting feedback, so it is worth finding on its
        // own rather than by reading diffs.
        action: nextIsActive ? "branch.activated" : "branch.deactivated",
        entityType: "Branch",
        entityId: id,
        before: auditSnapshot(before, AUDITED_FIELDS),
        after: auditSnapshot({ ...before, isActive: nextIsActive }, AUDITED_FIELDS),
      },
      tx,
    );
  });

  revalidatePath("/admin/branches");
  revalidatePath(`/admin/branches/${id}`);
  revalidatePath(`/admin/branches/${id}/settings`);
  revalidatePath("/admin");
}

export async function toggleGeofenceEnabled(formData: FormData): Promise<void> {
  const id = String(formData.get("id"));
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "branch:write", { branchId: id })) {
    throw new Error("Unauthorized to modify branch geofence");
  }

  const nextGeofenceEnabled = formData.get("nextGeofenceEnabled") === "true";

  await prisma.$transaction(async (tx) => {
    const before = await tx.branch.findUniqueOrThrow({ where: { id } });

    if (nextGeofenceEnabled && (before.latitude == null || before.longitude == null)) {
      throw new Error("Cannot enable geofencing without branch coordinates. Set latitude and longitude first.");
    }

    const after = await tx.branch.update({
      where: { id },
      data: { geofenceEnabled: nextGeofenceEnabled },
    });

    await recordAudit(
      {
        actor: auditActorFrom(actor),
        action: nextGeofenceEnabled ? "branch.geofence.enabled" : "branch.geofence.disabled",
        entityType: "Branch",
        entityId: id,
        before: auditSnapshot(before, AUDITED_FIELDS),
        after: auditSnapshot(after, AUDITED_FIELDS),
      },
      tx,
    );
  });

  revalidatePath("/admin/branches");
  revalidatePath(`/admin/branches/${id}`);
  revalidatePath(`/admin/branches/${id}/settings`);
  revalidatePath("/admin");
}

export async function updateBranchGeofence(
  branchId: string,
  _prevState: BranchFormState,
  formData: FormData,
): Promise<BranchFormState> {
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "branch:write", { branchId })) {
    return { error: "You do not have permission to update branch geofencing." };
  }

  const rawRadius = formData.get("geofenceRadiusMeters");
  const radius = rawRadius ? Number(rawRadius) : 150;
  const rawMaxAcc = formData.get("maxAcceptableAccuracyMeters");
  const maxAcc = rawMaxAcc ? Number(rawMaxAcc) : 100;
  const rawWifiBssids = String(formData.get("wifiBssids") ?? "");
  const { bssids: parsedBssids, invalid: invalidBssids } = parseBranchWifiBssids(rawWifiBssids);

  if (invalidBssids.length > 0) {
    return {
      error: `Invalid Wi-Fi router MAC address (BSSID): ${invalidBssids.join(", ")}. Expected format like AA:BB:CC:11:22:33.`,
      fieldErrors: {
        wifiBssids: `Invalid MAC format: ${invalidBssids.join(", ")}`,
      },
    };
  }

  const parsed = branchGeofenceUpdateSchema.safeParse({
    latitude: parseCoord(formData.get("latitude")),
    longitude: parseCoord(formData.get("longitude")),
    geofenceRadiusMeters: radius,
    maxAcceptableAccuracyMeters: maxAcc,
    geofenceEnabled: formData.get("geofenceEnabled") === "on" || formData.get("geofenceEnabled") === "true",
    wifiBssids: parsedBssids,
  });

  if (!parsed.success) {
    return { error: "Please fix the coordinate errors.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  if (parsed.data.geofenceEnabled && (parsed.data.latitude == null || parsed.data.longitude == null)) {
    return {
      error: "Coordinates required",
      fieldErrors: {
        latitude: "Latitude is required when geofencing is enabled",
        longitude: "Longitude is required when geofencing is enabled",
      },
    };
  }

  await prisma.$transaction(async (tx) => {
    const before = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const after = await tx.branch.update({
      where: { id: branchId },
      data: {
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        geofenceRadiusMeters: parsed.data.geofenceRadiusMeters,
        maxAcceptableAccuracyMeters: parsed.data.maxAcceptableAccuracyMeters,
        geofenceEnabled: parsed.data.geofenceEnabled,
        wifiBssids: parsed.data.wifiBssids,
      },
    });

    await recordAudit(
      {
        actor: auditActorFrom(actor),
        action: "branch.geofence.updated",
        entityType: "Branch",
        entityId: branchId,
        before: auditSnapshot(before, AUDITED_FIELDS),
        after: auditSnapshot(after, AUDITED_FIELDS),
      },
      tx,
    );
  });

  revalidatePath("/admin/branches");
  revalidatePath(`/admin/branches/${branchId}`);
  revalidatePath(`/admin/branches/${branchId}/settings`);
  revalidatePath("/admin");
  return { success: true };
}

const schedulingModeSchema = z.object({
  branchId: z.string().min(1),
  schedulingMode: z.enum(["ROTATING_ROTA", "FIXED_SCHEDULE"]),
  fixedShiftStartMinute: z.number().int().min(0).max(1439).nullable(),
  fixedShiftEndMinute: z.number().int().min(0).max(1439).nullable(),
  fixedUnpaidBreakMinutes: z.number().int().min(0).max(480).default(0),
  fixedWorkDays: z.array(z.number().int().min(1).max(7)).min(1, "Select at least one working day."),
  fixedOffOnPublicHolidays: z.boolean(),
});

export async function updateBranchSchedulingModeAction(input: {
  branchId: string;
  schedulingMode: "ROTATING_ROTA" | "FIXED_SCHEDULE";
  fixedShiftStartMinute: number | null;
  fixedShiftEndMinute: number | null;
  fixedUnpaidBreakMinutes?: number;
  fixedWorkDays: number[];
  fixedOffOnPublicHolidays: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const parsed = schedulingModeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid scheduling settings." };
  }

  const {
    branchId,
    schedulingMode,
    fixedShiftStartMinute,
    fixedShiftEndMinute,
    fixedUnpaidBreakMinutes,
    fixedWorkDays,
    fixedOffOnPublicHolidays,
  } = parsed.data;

  const actor = await requireBranchPermission("branch:write", branchId);

  if (
    schedulingMode === "FIXED_SCHEDULE" &&
    (fixedShiftStartMinute === null || fixedShiftEndMinute === null)
  ) {
    return { ok: false, error: "Start and end times are required for Fixed Schedule mode." };
  }

  await prisma.$transaction(async (tx) => {
    const before = await tx.branch.findUniqueOrThrow({ where: { id: branchId } });
    const after = await tx.branch.update({
      where: { id: branchId },
      data: {
        schedulingMode,
        fixedShiftStartMinute: schedulingMode === "FIXED_SCHEDULE" ? fixedShiftStartMinute : before.fixedShiftStartMinute,
        fixedShiftEndMinute: schedulingMode === "FIXED_SCHEDULE" ? fixedShiftEndMinute : before.fixedShiftEndMinute,
        fixedUnpaidBreakMinutes: schedulingMode === "FIXED_SCHEDULE" ? fixedUnpaidBreakMinutes : before.fixedUnpaidBreakMinutes,
        fixedWorkDays: schedulingMode === "FIXED_SCHEDULE" ? [...new Set(fixedWorkDays)].sort((a, b) => a - b) : before.fixedWorkDays,
        fixedOffOnPublicHolidays,
      },
    });

    await recordAudit(
      {
        actor: auditActorFrom(actor),
        action: "branch.scheduling.updated",
        entityType: "Branch",
        entityId: branchId,
        before: {
          schedulingMode: before.schedulingMode,
          fixedShiftStartMinute: before.fixedShiftStartMinute,
          fixedShiftEndMinute: before.fixedShiftEndMinute,
          fixedUnpaidBreakMinutes: before.fixedUnpaidBreakMinutes,
          fixedWorkDays: before.fixedWorkDays,
          fixedOffOnPublicHolidays: before.fixedOffOnPublicHolidays,
        },
        after: {
          schedulingMode: after.schedulingMode,
          fixedShiftStartMinute: after.fixedShiftStartMinute,
          fixedShiftEndMinute: after.fixedShiftEndMinute,
          fixedUnpaidBreakMinutes: after.fixedUnpaidBreakMinutes,
          fixedWorkDays: after.fixedWorkDays,
          fixedOffOnPublicHolidays: after.fixedOffOnPublicHolidays,
        },
      },
      tx,
    );
  });

  revalidatePath("/admin/branches");
  revalidatePath(`/admin/branches/${branchId}`);
  revalidatePath(`/admin/branches/${branchId}/settings`);
  revalidatePath("/admin/shifts");
  return { ok: true };
}

const recipientItemSchema = z.object({
  email: z.string().trim().email("Invalid email address"),
  name: z.string().trim().max(120).optional(),
  roleLabel: z.string().trim().max(100).optional(),
  userId: z.string().nullish(),
  enabled: z.boolean(),
});

const saveRecipientsSchema = z.object({
  branchId: z.string().min(1),
  recipients: z.array(recipientItemSchema),
});

export async function getBranchRecipientsAction(
  branchId: string,
): Promise<{ success: boolean; data?: ConfigurableRecipient[]; error?: string }> {
  try {
    await requireBranchPermission("branch:read", branchId);
    const data = await listConfigurableRecipientsForBranch(branchId);
    return { success: true, data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load recipients";
    return { success: false, error: message };
  }
}

export async function saveBranchRecipientsAction(
  branchId: string,
  recipients: SaveRecipientInput[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const actor = await requireBranchPermission("branch:write", branchId);
    const parsed = saveRecipientsSchema.parse({ branchId, recipients });
    await saveBranchFeedbackRecipients(branchId, parsed.recipients, actor);
    revalidatePath(`/admin/branches/${branchId}`);
    revalidatePath(`/admin/branches/${branchId}/settings`);
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to save recipients";
    return { success: false, error: message };
  }
}

