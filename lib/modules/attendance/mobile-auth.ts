import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { ProviderType } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import { seal, open } from "@/lib/platform/secret-box";
import {
  normalizePhoneNumber,
  dispatchOtpViaGateway,
  formatGhanaTel,
  type SendOtpResult,
} from "@/lib/platform/sms";
import { recordAudit, SYSTEM_ACTOR } from "@/lib/platform/audit";
import { scoped } from "@/lib/platform/logger";
import {
  getReviewDemoConfig,
  isReviewDemoLogin,
  isReviewDemoPhone,
} from "./review-demo";

const log = scoped("mobile-auth");

export interface RequestOtpOverrides {
  name?: string;
  email?: string;
  code?: string;
}

export interface RequestOtpResult {
  ok: boolean;
  message: string;
  challengeToken?: string;
  expiresInSeconds?: number;
  error?: "EMPLOYEE_NOT_FOUND" | "EMPLOYEE_NOT_ACTIVE" | "SMS_FAILED";
  debugOtp?: string;
}

export interface VerifyOtpInput {
  phone: string;
  code: string;
  challengeToken?: string;
  deviceId?: string;
  /**
   * The random install ID older app versions bound the phone by. Sent by newer
   * apps alongside the hardware-based `deviceId` so an existing binding can be
   * carried over instead of locking the person out. See `verifyMobileOtp`.
   */
  legacyDeviceId?: string;
  deviceName?: string;
}

export interface MobileBranchInfo {
  id: string;
  name: string;
  slug: string;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusMeters: number;
  geofenceEnabled: boolean;
}

export interface MobileEmployeeProfile {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  name: string;
  phone: string | null;
  email?: string | null;
  jobTitle?: string | null;
  branches: MobileBranchInfo[];
}

export interface VerifyOtpResult {
  ok: boolean;
  message: string;
  employee?: MobileEmployeeProfile;
  assignedBranches?: MobileBranchInfo[];
  branches?: MobileBranchInfo[];
  deviceToken?: string;
  error?:
    | "INVALID_CHALLENGE"
    | "OTP_EXPIRED"
    | "INVALID_CODE"
    | "EMPLOYEE_NOT_FOUND"
    | "EMPLOYEE_NOT_ACTIVE"
    | "DEVICE_BOUND_TO_OTHER"
    | "EMPLOYEE_ALREADY_BOUND";
}

interface OtpChallengePayload {
  employeeId: string;
  phone: string;
  codeHash: string;
  expiresAt: number;
}

// In-memory cache of recent challenges keyed by normalized phone (TTL 5 mins)
const recentChallenges = new Map<string, { challengeToken: string; expiresAt: number }>();

export function getRecentChallengeToken(phone: string): string | null {
  const normalized = normalizePhoneNumber(phone);
  const entry = recentChallenges.get(normalized);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    recentChallenges.delete(normalized);
    return null;
  }
  return entry.challengeToken;
}

function hashCode(code: string): string {
  return createHash("sha256").update(code.trim()).digest("hex");
}

/**
 * For the app-store review demo account only: when the fixed demo code is
 * submitted, mint a fresh challenge so it never expires. The normal checks
 * (phone match, expiry, hash comparison) then run against it unchanged.
 * Returns null for every other phone or code.
 */
async function reviewDemoChallengeToken(phone: string, code: string): Promise<string | null> {
  if (!isReviewDemoLogin(phone, code)) return null;

  const normalized = normalizePhoneNumber(phone);
  const localGhana = normalized.startsWith("+233") ? `0${normalized.slice(4)}` : normalized;
  const employee = await prisma.employee.findFirst({
    where: {
      status: "ACTIVE",
      OR: [{ phone: phone.trim() }, { phone: normalized }, { phone: localGhana }],
    },
    select: { id: true },
  });
  if (!employee) return null;

  const payload: OtpChallengePayload = {
    employeeId: employee.id,
    phone: normalized,
    codeHash: hashCode(code),
    expiresAt: Date.now() + 5 * 60 * 1000,
  };
  return seal(JSON.stringify(payload), "mobile-otp");
}

/**
 * Requests an SMS verification code for a staff member using their registered mobile phone number.
 * Dispatches the OTP via the Nana Trade Server notification gateway.
 */
export async function requestMobileOtp(
  rawPhone: string,
  overrides?: RequestOtpOverrides,
): Promise<RequestOtpResult> {
  const normalized = normalizePhoneNumber(rawPhone);
  const rawDigits = rawPhone.replace(/[^\d]/g, "");
  const localGhana = normalized.startsWith("+233") ? `0${normalized.slice(4)}` : normalized;

  // Search across common phone representations in the database
  const employee = await prisma.employee.findFirst({
    where: {
      status: "ACTIVE",
      OR: [
        { phone: rawPhone.trim() },
        { phone: normalized },
        { phone: localGhana },
        { phone: rawDigits },
      ],
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      employeeCode: true,
      phone: true,
      email: true,
      status: true,
    },
  });

  if (!employee) {
    log.warn("Mobile OTP requested for unrecognised phone number", { phone: normalized });
    return {
      ok: false,
      error: "EMPLOYEE_NOT_FOUND",
      message: "Phone number not recognized. Please verify your number or contact your branch manager.",
    };
  }

  const name = overrides?.name || employee.firstName || "Staff";
  const email = overrides?.email || employee.email || undefined;
  const clientCode = overrides?.code || employee.employeeCode || "MF7890";

  // Dispatch the OTP via the Nana Trade Server gateway. The app-store review
  // demo account skips the gateway: reviewers cannot receive an SMS.
  const demoConfig = isReviewDemoPhone(normalized) ? getReviewDemoConfig() : null;
  const otpResult: SendOtpResult = demoConfig
    ? { ok: true, otp: demoConfig.otp, message: "Verification code sent to your mobile phone." }
    : await dispatchOtpViaGateway({
        tel: formatGhanaTel(employee.phone || rawPhone),
        name,
        email,
        code: clientCode,
      });

  if (!otpResult.ok || !otpResult.otp) {
    log.error("Failed to dispatch mobile OTP via gateway", {
      phone: normalized,
      error: otpResult.error,
    });
    return {
      ok: false,
      error: "SMS_FAILED",
      message: otpResult.error || "Could not send SMS verification code. Please try again shortly.",
    };
  }

  const code = otpResult.otp;
  const codeHash = hashCode(code);
  const expiresInSeconds = 300; // 5 minutes
  const expiresAt = Date.now() + expiresInSeconds * 1000;

  // Seal the challenge token with AES-256-GCM
  const challengePayload: OtpChallengePayload = {
    employeeId: employee.id,
    phone: normalized,
    codeHash,
    expiresAt,
  };

  const challengeToken = seal(JSON.stringify(challengePayload), "mobile-otp");
  recentChallenges.set(normalized, { challengeToken, expiresAt });

  log.info("Mobile OTP challenge issued", {
    employeeId: employee.id,
    phone: normalized,
    simulated: otpResult.simulated,
  });

  return {
    ok: true,
    message: otpResult.message || "Verification code sent to your mobile phone.",
    challengeToken,
    expiresInSeconds,
    ...(otpResult.simulated ? { debugOtp: code } : {}),
  };
}

/**
 * Verifies a 6-digit OTP code against the issued challenge token and binds the device.
 */
export async function verifyMobileOtp(input: VerifyOtpInput): Promise<VerifyOtpResult> {
  const { phone, code, deviceName } = input;
  const deviceId = input.deviceId || `device_mobile_${phone.replace(/\D/g, "")}`;
  const effectiveChallengeToken =
    (await reviewDemoChallengeToken(phone, code)) ||
    input.challengeToken ||
    getRecentChallengeToken(phone);

  if (!effectiveChallengeToken) {
    log.warn("No challenge token provided and none cached for phone", { phone });
    return {
      ok: false,
      error: "INVALID_CHALLENGE",
      message: "Session challenge expired or missing. Please request a new code.",
    };
  }

  // 1. Decrypt and validate the challenge token
  let payload: OtpChallengePayload;
  try {
    const json = open(effectiveChallengeToken, "mobile-otp");
    payload = JSON.parse(json) as OtpChallengePayload;
  } catch (err) {
    log.warn("Invalid mobile OTP challenge token submitted", { error: err });
    return {
      ok: false,
      error: "INVALID_CHALLENGE",
      message: "Invalid or expired session challenge. Please request a new code.",
    };
  }

  // 2. Check phone matches challenge session
  const normalizedPhone = normalizePhoneNumber(phone);
  if (payload.phone !== normalizedPhone) {
    log.warn("Phone number mismatch for mobile OTP", {
      employeeId: payload.employeeId,
      expected: payload.phone,
      received: normalizedPhone,
    });
    return {
      ok: false,
      error: "INVALID_CHALLENGE",
      message: "Phone number does not match challenge session. Please request a new code.",
    };
  }

  // 3. Check expiration
  if (Date.now() > payload.expiresAt) {
    log.warn("Expired mobile OTP submitted", { employeeId: payload.employeeId });
    return {
      ok: false,
      error: "OTP_EXPIRED",
      message: "Verification code has expired. Please request a new code.",
    };
  }

  // 4. Timing-safe comparison of code hash
  const submittedHash = Buffer.from(hashCode(code), "hex");
  const expectedHash = Buffer.from(payload.codeHash, "hex");

  if (submittedHash.length !== expectedHash.length || !timingSafeEqual(submittedHash, expectedHash)) {
    log.warn("Incorrect mobile OTP code submitted", { employeeId: payload.employeeId });
    return {
      ok: false,
      error: "INVALID_CODE",
      message: "Incorrect verification code. Please check and try again.",
    };
  }

  // 4. Load full employee and assigned branches
  const employee = await prisma.employee.findUnique({
    where: { id: payload.employeeId },
    include: {
      branchAssignments: {
        include: {
          branch: {
            select: {
              id: true,
              name: true,
              slug: true,
              latitude: true,
              longitude: true,
              geofenceRadiusMeters: true,
              geofenceEnabled: true,
            },
          },
        },
      },
    },
  });

  if (!employee) {
    return {
      ok: false,
      error: "EMPLOYEE_NOT_FOUND",
      message: "Employee profile no longer exists.",
    };
  }

  if (employee.status !== "ACTIVE") {
    return {
      ok: false,
      error: "EMPLOYEE_NOT_ACTIVE",
      message: "Employee account is not active. Please contact management.",
    };
  }

  // 5. Enforce strict 1:1 hardware device binding
  // The app-store review demo account is exempt from both rules and is never
  // bound, so a reviewer's device cannot collide with a real employee's.
  const isReviewDemo = isReviewDemoPhone(payload.phone);

  // Rule 1: A physical phone can only belong to ONE active employee.
  const existingDeviceBinding = await prisma.employeeDeviceIdentity.findFirst({
    where: {
      providerType: ProviderType.MOBILE_APP,
      externalId: deviceId,
      revokedAt: null,
    },
  });

  if (!isReviewDemo && existingDeviceBinding && existingDeviceBinding.employeeId !== employee.id) {
    log.warn("Hardware device conflict: device already bound to another staff member", {
      deviceId,
      currentEmployeeId: employee.id,
      boundEmployeeId: existingDeviceBinding.employeeId,
      phone: normalizedPhone,
    });

    try {
      await recordAudit({
        actor: SYSTEM_ACTOR,
        action: "security.device_binding_conflict",
        entityType: "employee",
        entityId: employee.id,
        metadata: {
          attemptedDeviceId: deviceId,
          existingEmployeeId: existingDeviceBinding.employeeId,
          phone: normalizedPhone,
        },
      });
    } catch (auditErr) {
      log.warn("Failed to write audit log for device binding conflict", { auditErr });
    }

    return {
      ok: false,
      error: "DEVICE_BOUND_TO_OTHER",
      message:
        "This device is registered to another employee. Device sharing is prohibited. Please contact your manager or clock in at the branch terminal.",
    };
  }

  // Rule 2: An employee can only have ONE active mobile phone registered.
  const activeEmployeeBindings = await prisma.employeeDeviceIdentity.findMany({
    where: {
      providerType: ProviderType.MOBILE_APP,
      employeeId: employee.id,
      revokedAt: null,
    },
    orderBy: { enrolledAt: "asc" },
  });

  // If the employee somehow has more than one active row (e.g. from older push-token
  // registrations), prefer the one matching this device or its legacy install ID
  // rather than letting an arbitrary row cause a false lockout.
  const legacyDeviceId = input.legacyDeviceId?.trim() || null;
  let existingEmployeeBinding =
    activeEmployeeBindings.find((b) => b.externalId === deviceId) ??
    (legacyDeviceId ? activeEmployeeBindings.find((b) => b.externalId === legacyDeviceId) : undefined) ??
    activeEmployeeBindings[0] ??
    null;

  // Moving off random install IDs. Older apps bound a phone by a random ID kept
  // in app storage, which is lost on reinstall or "Clear storage" — and the
  // same phone then looked like a second one. Newer apps send the phone's
  // hardware ID plus that old install ID. A binding made under the old ID is
  // this same phone, so it is moved to the hardware ID once, here, rather than
  // making IT release everyone. Rule 1 above has already confirmed the
  // hardware ID is not bound to anyone else.
  if (
    !isReviewDemo &&
    existingEmployeeBinding &&
    legacyDeviceId &&
    legacyDeviceId !== deviceId &&
    existingEmployeeBinding.externalId === legacyDeviceId
  ) {
    existingEmployeeBinding = await prisma.employeeDeviceIdentity.update({
      where: { id: existingEmployeeBinding.id },
      data: { externalId: deviceId, deviceId },
    });

    log.info("Mobile device binding moved from install ID to hardware ID", {
      employeeId: employee.id,
      previousDeviceId: legacyDeviceId,
      deviceId,
    });

    try {
      await recordAudit({
        actor: SYSTEM_ACTOR,
        action: "security.device_identity_upgraded",
        entityType: "employee",
        entityId: employee.id,
        metadata: { previousDeviceId: legacyDeviceId, newDeviceId: deviceId },
      });
    } catch (auditErr) {
      log.warn("Failed to write audit log for device identity upgrade", { auditErr });
    }
  }

  if (!isReviewDemo && existingEmployeeBinding && existingEmployeeBinding.externalId !== deviceId) {
    log.warn("Employee multi-device attempt: employee already has active device binding", {
      employeeId: employee.id,
      attemptedDeviceId: deviceId,
      existingDeviceId: existingEmployeeBinding.externalId,
      phone: normalizedPhone,
    });

    try {
      await recordAudit({
        actor: SYSTEM_ACTOR,
        action: "security.employee_multi_device_attempt",
        entityType: "employee",
        entityId: employee.id,
        metadata: {
          attemptedDeviceId: deviceId,
          existingDeviceId: existingEmployeeBinding.externalId,
          phone: normalizedPhone,
        },
      });
    } catch (auditErr) {
      log.warn("Failed to write audit log for multi device attempt", { auditErr });
    }

    return {
      ok: false,
      error: "EMPLOYEE_ALREADY_BOUND",
      message:
        "Your account is already bound to another phone. You are only permitted 1 registered device. Contact your manager to transfer devices.",
    };
  }

  // Register device if not yet bound
  if (!isReviewDemo && !existingEmployeeBinding) {
    try {
      await prisma.employeeDeviceIdentity.create({
        data: {
          employeeId: employee.id,
          providerType: ProviderType.MOBILE_APP,
          externalId: deviceId,
          deviceId,
          label: deviceName || "Staff Smartphone",
        },
      });
    } catch (bindErr) {
      log.warn("Could not bind device identity in database", { bindErr });
    }
  }

  // 5b. Stamp lastMobileLoginAt on the employee record (server-side only)
  try {
    await prisma.employee.update({
      where: { id: employee.id },
      data: { lastMobileLoginAt: new Date() },
    });
  } catch (loginStampErr) {
    log.warn("Could not update employee lastMobileLoginAt", { loginStampErr });
  }

  // 6. Generate signed device session token (valid for 30 days)
  const deviceToken = createDeviceToken({
    employeeId: employee.id,
    deviceId,
    phone: payload.phone,
  });

  const branches: MobileBranchInfo[] = employee.branchAssignments.map((a) => ({
    id: a.branch.id,
    name: a.branch.name,
    slug: a.branch.slug,
    latitude: a.branch.latitude,
    longitude: a.branch.longitude,
    geofenceRadiusMeters: a.branch.geofenceRadiusMeters,
    geofenceEnabled: a.branch.geofenceEnabled,
  }));

  log.info("Mobile device authenticated and paired", {
    employeeId: employee.id,
    deviceId,
    branchCount: branches.length,
  });

  const fullName = `${employee.firstName} ${employee.lastName}`.trim();

  return {
    ok: true,
    message: "Device registered and authenticated successfully.",
    employee: {
      id: employee.id,
      employeeCode: employee.employeeCode,
      firstName: employee.firstName,
      lastName: employee.lastName,
      name: fullName,
      phone: employee.phone,
      email: employee.email ?? null,
      jobTitle: employee.jobTitle,
      branches,
    },
    assignedBranches: branches,
    branches,
    deviceToken,
  };
}

export interface DeviceSessionPayload {
  employeeId: string;
  deviceId: string;
  phone: string;
  issuedAt: number;
  expiresAt: number;
}

export type VerifyDeviceTokenResult =
  | { ok: true; payload: DeviceSessionPayload }
  | {
      ok: false;
      error: "MISSING_TOKEN" | "INVALID_TOKEN" | "TOKEN_EXPIRED" | "DEVICE_REVOKED";
      message: string;
    };

/**
 * Generates a signed AES-256-GCM device session token.
 */
export function createDeviceToken(payload: {
  employeeId: string;
  deviceId: string;
  phone: string;
  expiresInMs?: number;
}): string {
  const sessionPayload: DeviceSessionPayload = {
    employeeId: payload.employeeId,
    deviceId: payload.deviceId,
    phone: payload.phone,
    issuedAt: Date.now(),
    expiresAt: Date.now() + (payload.expiresInMs ?? 30 * 24 * 60 * 60 * 1000),
  };
  return seal(JSON.stringify(sessionPayload), "mobile-session");
}

/**
 * Verifies a signed 30-day mobile device token issued by verifyMobileOtp.
 */
export function verifyDeviceToken(token?: string | null): VerifyDeviceTokenResult {
  if (!token || !token.trim()) {
    return {
      ok: false,
      error: "MISSING_TOKEN",
      message: "Mobile device authentication token is required.",
    };
  }

  try {
    const raw = open(token.trim(), "mobile-session");
    const payload = JSON.parse(raw) as DeviceSessionPayload;

    if (!payload.employeeId || !payload.expiresAt) {
      return {
        ok: false,
        error: "INVALID_TOKEN",
        message: "Invalid device token structure.",
      };
    }

    if (Date.now() > payload.expiresAt) {
      return {
        ok: false,
        error: "TOKEN_EXPIRED",
        message: "Device session has expired. Please re-authenticate via SMS.",
      };
    }

    return { ok: true, payload };
  } catch {
    return {
      ok: false,
      error: "INVALID_TOKEN",
      message: "Invalid or tampered device authentication token.",
    };
  }
}

/**
 * Verifies the signed 30-day mobile device token AND confirms the device
 * binding has not been released/revoked by an admin.
 *
 * Returns `DEVICE_REVOKED` when IT has released the phone so the app can
 * immediately force sign-out instead of allowing a released phone to keep
 * clocking in until the 30-day token expires.
 */
export async function verifyActiveDeviceSession(
  token?: string | null,
): Promise<VerifyDeviceTokenResult> {
  const tokenResult = verifyDeviceToken(token);
  if (!tokenResult.ok) {
    return tokenResult;
  }

  const { payload } = tokenResult;
  if (isReviewDemoPhone(payload.phone)) {
    return tokenResult;
  }

  const activeBinding = await prisma.employeeDeviceIdentity.findFirst({
    where: {
      employeeId: payload.employeeId,
      providerType: ProviderType.MOBILE_APP,
      externalId: payload.deviceId,
      revokedAt: null,
    },
    select: { id: true },
  });

  if (!activeBinding) {
    return {
      ok: false,
      error: "DEVICE_REVOKED",
      message: "This device has been released from your account. Please sign out and sign in again.",
    };
  }

  return tokenResult;
}
