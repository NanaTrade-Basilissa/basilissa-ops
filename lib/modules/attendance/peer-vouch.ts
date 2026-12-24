import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/platform/prisma";
import { dateKeyInZone } from "@/lib/platform/date";

/**
 * Peer QR + BLE Proximity Vouching for Attendance Clock-Ins.
 *
 * Security model:
 *   1. Only an employee who is ALREADY clocked in today at the same branch
 *      via real GPS or Wi-Fi (NOT via a previous peer vouch — zero daisy-chaining)
 *      can issue a vouch QR code.
 *   2. Each vouch token is single-use, 32 random bytes (stored as SHA-256 hash),
 *      and expires in 60 seconds.
 *   3. Each vouch also carries an 8-hex-char `bleNonce` advertised over
 *      foreground BLE when supported so the scanner can cryptographically prove
 *      physical phone-to-phone adjacency (defeating screenshots).
 *   4. Each employee may vouch for at most MAX_DAILY_VOUCHES_PER_EMPLOYEE
 *      colleagues per workDate, and every redemption logs `voucherEmployeeId`.
 */

export const PEER_VOUCH_TTL_SECONDS = 60;
export const MAX_DAILY_VOUCHES_PER_EMPLOYEE = 3;

/** Fixed BLE Service UUID used by Basilissa Staff mobile apps for foreground proximity check. */
export const BASILISSA_BLE_SERVICE_UUID = "7b5a1c40-8f3d-4e2a-9c1b-6d4e2f8a1001";

function hashToken(token: string): string {
  return createHash("sha256").update(token.trim()).digest("hex");
}

export type CreatePeerVouchResult =
  | {
      ok: true;
      vouchId: string;
      token: string;
      bleNonce: string;
      bleServiceUuid: string;
      branchId: string;
      branchName: string;
      expiresAt: string;
      ttlSeconds: number;
      remainingVouchesToday: number;
    }
  | {
      ok: false;
      error:
        | "NOT_CLOCKED_IN"
        | "DAISY_CHAIN_NOT_ALLOWED"
        | "DAILY_VOUCH_LIMIT_REACHED"
        | "BRANCH_NOT_FOUND";
      message: string;
    };

/**
 * Checks whether an employee is currently eligible to vouch for a colleague at
 * a branch today (clocked in today via non-vouched method and under daily cap).
 */
export async function checkPeerVouchEligibility(
  employeeId: string,
  branchId: string,
  now: Date = new Date(),
): Promise<{
  eligible: boolean;
  reason?: "NOT_CLOCKED_IN" | "DAISY_CHAIN_NOT_ALLOWED" | "DAILY_VOUCH_LIMIT_REACHED" | "BRANCH_NOT_FOUND";
  branchName?: string;
  workDate?: Date;
  remainingVouchesToday: number;
}> {
  const branch = await prisma.branch.findUnique({
    where: { id: branchId },
    select: { id: true, name: true, timezone: true },
  });
  if (!branch) {
    return { eligible: false, reason: "BRANCH_NOT_FOUND", remainingVouchesToday: 0 };
  }

  const branchTz = branch.timezone || "Africa/Accra";
  const todayKey = dateKeyInZone(now, branchTz);
  const workDate = new Date(`${todayKey}T00:00:00.000Z`);

  const todayDay = await prisma.attendanceDay.findUnique({
    where: {
      employeeId_workDate: {
        employeeId,
        workDate,
      },
    },
    select: {
      branchId: true,
      actualIn: true,
      actualOut: true,
      flags: true,
    },
  });

  if (!todayDay || todayDay.branchId !== branchId || !todayDay.actualIn || todayDay.actualOut) {
    return {
      eligible: false,
      reason: "NOT_CLOCKED_IN",
      branchName: branch.name,
      workDate,
      remainingVouchesToday: 0,
    };
  }

  // Strictly block daisy-chaining: someone who clocked in via PEER_VOUCHED cannot vouch for others
  const wasVouchedToday =
    todayDay.flags.includes("PEER_VOUCHED") ||
    Boolean(
      await prisma.attendancePeerVouch.findFirst({
        where: {
          redeemedByEmployeeId: employeeId,
          workDate,
        },
        select: { id: true },
      }),
    );

  if (wasVouchedToday) {
    return {
      eligible: false,
      reason: "DAISY_CHAIN_NOT_ALLOWED",
      branchName: branch.name,
      workDate,
      remainingVouchesToday: 0,
    };
  }

  const usedToday = await prisma.attendancePeerVouch.count({
    where: {
      voucherEmployeeId: employeeId,
      workDate,
      redeemedAt: { not: null },
    },
  });

  const remaining = Math.max(0, MAX_DAILY_VOUCHES_PER_EMPLOYEE - usedToday);
  if (remaining === 0) {
    return {
      eligible: false,
      reason: "DAILY_VOUCH_LIMIT_REACHED",
      branchName: branch.name,
      workDate,
      remainingVouchesToday: 0,
    };
  }

  return {
    eligible: true,
    branchName: branch.name,
    workDate,
    remainingVouchesToday: remaining,
  };
}

/**
 * Mints a 60-second single-use peer vouch token + BLE nonce for a verified
 * colleague already clocked in at the branch.
 */
export async function createPeerVouch(
  voucherEmployeeId: string,
  branchId: string,
  now: Date = new Date(),
): Promise<CreatePeerVouchResult> {
  const check = await checkPeerVouchEligibility(voucherEmployeeId, branchId, now);
  if (!check.eligible || !check.workDate || !check.branchName) {
    const messages: Record<string, string> = {
      BRANCH_NOT_FOUND: "Branch not found.",
      NOT_CLOCKED_IN: "You must be clocked in at this branch before vouching for a colleague.",
      DAISY_CHAIN_NOT_ALLOWED: "Only staff who clocked in with GPS or branch Wi-Fi can vouch for a colleague.",
      DAILY_VOUCH_LIMIT_REACHED: `You have already vouched for ${MAX_DAILY_VOUCHES_PER_EMPLOYEE} colleagues today.`,
    };
    return {
      ok: false,
      error: check.reason ?? "NOT_CLOCKED_IN",
      message: messages[check.reason ?? "NOT_CLOCKED_IN"],
    };
  }

  const rawToken = randomBytes(24).toString("base64url");
  const bleNonce = randomBytes(4).toString("hex");
  const expiresAt = new Date(now.getTime() + PEER_VOUCH_TTL_SECONDS * 1000);

  const vouch = await prisma.attendancePeerVouch.create({
    data: {
      tokenHash: hashToken(rawToken),
      bleNonce,
      voucherEmployeeId,
      branchId,
      workDate: check.workDate,
      expiresAt,
    },
    select: { id: true },
  });

  return {
    ok: true,
    vouchId: vouch.id,
    token: rawToken,
    bleNonce,
    bleServiceUuid: BASILISSA_BLE_SERVICE_UUID,
    branchId,
    branchName: check.branchName,
    expiresAt: expiresAt.toISOString(),
    ttlSeconds: PEER_VOUCH_TTL_SECONDS,
    remainingVouchesToday: check.remainingVouchesToday,
  };
}

export type RedeemPeerVouchInput = {
  token: string;
  redeemerEmployeeId: string;
  branchId: string;
  bleVerified?: boolean;
  bleRssi?: number | null;
  now?: Date;
};

export type RedeemPeerVouchResult =
  | {
      ok: true;
      vouchId: string;
      voucherEmployeeId: string;
      voucherName: string;
      bleVerified: boolean;
      bleRssi: number | null;
    }
  | {
      ok: false;
      error:
        | "VOUCH_INVALID"
        | "VOUCH_EXPIRED"
        | "VOUCH_ALREADY_USED"
        | "VOUCH_WRONG_BRANCH"
        | "VOUCH_SELF_NOT_ALLOWED"
        | "VOUCH_LIMIT_EXCEEDED";
      message: string;
    };

/**
 * Validates and atomically redeems a colleague's 60-second vouch token.
 */
export async function redeemPeerVouch(
  input: RedeemPeerVouchInput,
): Promise<RedeemPeerVouchResult> {
  const now = input.now ?? new Date();
  const tokenHash = hashToken(input.token);

  const vouch = await prisma.attendancePeerVouch.findUnique({
    where: { tokenHash },
    include: {
      voucher: {
        select: { id: true, firstName: true, lastName: true, status: true },
      },
    },
  });

  if (!vouch || vouch.voucher.status !== "ACTIVE") {
    return {
      ok: false,
      error: "VOUCH_INVALID",
      message: "Colleague QR code is invalid. Ask your colleague to open a fresh code.",
    };
  }

  if (vouch.redeemedAt) {
    return {
      ok: false,
      error: "VOUCH_ALREADY_USED",
      message: "This QR code has already been used. Ask your colleague for a new one.",
    };
  }

  if (vouch.expiresAt.getTime() < now.getTime()) {
    return {
      ok: false,
      error: "VOUCH_EXPIRED",
      message: "This QR code expired. Ask your colleague to refresh it and scan again.",
    };
  }

  if (vouch.branchId !== input.branchId) {
    return {
      ok: false,
      error: "VOUCH_WRONG_BRANCH",
      message: "This colleague is clocked in at a different branch.",
    };
  }

  if (vouch.voucherEmployeeId === input.redeemerEmployeeId) {
    return {
      ok: false,
      error: "VOUCH_SELF_NOT_ALLOWED",
      message: "You cannot vouch for yourself.",
    };
  }

  const usedToday = await prisma.attendancePeerVouch.count({
    where: {
      voucherEmployeeId: vouch.voucherEmployeeId,
      workDate: vouch.workDate,
      redeemedAt: { not: null },
    },
  });
  if (usedToday >= MAX_DAILY_VOUCHES_PER_EMPLOYEE) {
    return {
      ok: false,
      error: "VOUCH_LIMIT_EXCEEDED",
      message: "This colleague has reached their daily vouch limit. Ask another colleague or supervisor.",
    };
  }

  // Atomic single-use redemption prevents race-condition double scans
  const updated = await prisma.attendancePeerVouch.updateMany({
    where: {
      id: vouch.id,
      redeemedAt: null,
    },
    data: {
      redeemedAt: now,
      redeemedByEmployeeId: input.redeemerEmployeeId,
      bleVerified: Boolean(input.bleVerified),
      bleRssi: typeof input.bleRssi === "number" ? Math.round(input.bleRssi) : null,
    },
  });

  if (updated.count === 0) {
    return {
      ok: false,
      error: "VOUCH_ALREADY_USED",
      message: "This QR code has already been used. Ask your colleague for a new one.",
    };
  }

  return {
    ok: true,
    vouchId: vouch.id,
    voucherEmployeeId: vouch.voucherEmployeeId,
    voucherName: `${vouch.voucher.firstName} ${vouch.voucher.lastName}`.trim(),
    bleVerified: Boolean(input.bleVerified),
    bleRssi: typeof input.bleRssi === "number" ? Math.round(input.bleRssi) : null,
  };
}
