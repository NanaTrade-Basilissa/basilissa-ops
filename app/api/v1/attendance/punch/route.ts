import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AttendanceDirection } from "@prisma/client";
import {
  isReviewDemoPhone,
  recordMobilePunch,
  verifyActiveDeviceSession,
} from "@/lib/modules/attendance/server";
import { rateLimit, getClientIp } from "@/lib/platform/rate-limit";
import { scoped } from "@/lib/platform/logger";

const log = scoped("attendance-punch");
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const nearbyWifiSchema = z.object({
  bssid: z.string().min(1).max(32),
  ssid: z.string().max(128).optional(),
  rssi: z.number().min(-120).max(0).optional(),
});

const peerVouchSchema = z.object({
  token: z.string().min(8).max(256),
  bleVerified: z.boolean().optional().default(false),
  bleRssi: z.number().min(-120).max(0).nullable().optional(),
});

const mobilePunchSchema = z.object({
  employeeId: z.string().optional(),
  branchId: z.string().min(1, "Branch ID is required"),
  direction: z.enum(["IN", "OUT"]),
  latitude: z.number().min(-90, "Invalid latitude").max(90, "Invalid latitude").nullable().optional(),
  longitude: z.number().min(-180, "Invalid longitude").max(180, "Invalid longitude").nullable().optional(),
  accuracyMeters: z.number().min(0, "Accuracy cannot be negative").max(5000, "Unrealistic accuracy").nullable().optional(),
  isMockLocation: z.boolean().optional().default(false),
  nearbyWifi: z.array(nearbyWifiSchema).max(60).optional(),
  peerVouch: peerVouchSchema.optional(),
  deviceId: z.string().optional(),
  deviceToken: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const limit = await rateLimit(`attendance-punch:${ip}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);

  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED", message: "Too many clock-in requests. Please wait a moment." },
      {
        status: 429,
        headers: { "Retry-After": Math.ceil((limit.resetAt - Date.now()) / 1000).toString() },
      },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "INVALID_JSON", message: "Malformed JSON payload" },
      { status: 400 },
    );
  }

  const parsed = mobilePunchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid input",
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  const {
    employeeId,
    branchId,
    direction,
    latitude,
    longitude,
    accuracyMeters,
    isMockLocation,
    nearbyWifi,
    peerVouch,
    deviceId,
    deviceToken,
    idempotencyKey,
  } = parsed.data;

  // Verify mobile device session token from Authorization header or request body
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const tokenToVerify = bearerToken || deviceToken;

  const tokenVerification = await verifyActiveDeviceSession(tokenToVerify);
  if (!tokenVerification.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: tokenVerification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
        message: tokenVerification.message,
      },
      { status: 401 },
    );
  }

  const effectiveEmployeeId = tokenVerification.payload.employeeId;
  if (employeeId && employeeId !== effectiveEmployeeId) {
    log.warn("Device token employeeId mismatch in mobile punch payload, using token identity", {
      tokenEmployeeId: effectiveEmployeeId,
      payloadEmployeeId: employeeId,
    });
  }

  const effectiveDeviceId = deviceId || tokenVerification.payload.deviceId;

  // The app-store review demo account may clock in repeatedly, on any day. Its
  // geofence exemption comes from its dedicated branch, which has none.
  const isReviewDemo = isReviewDemoPhone(tokenVerification.payload.phone);

  const hasCoordinates =
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    typeof accuracyMeters === "number";

  const result = await recordMobilePunch({
    employeeId: effectiveEmployeeId,
    branchId,
    direction: direction as AttendanceDirection,
    coordinates: hasCoordinates
      ? {
          latitude,
          longitude,
          accuracyMeters,
          isMockLocation,
        }
      : null,
    nearbyWifi,
    peerVouch,
    deviceId: effectiveDeviceId,
    idempotencyKey,
    ...(isReviewDemo ? { skipScheduleCheck: true } : {}),
  });

  if (!result.ok) {
    log.warn("Mobile attendance punch rejected", {
      employeeId: effectiveEmployeeId,
      branchId,
      direction,
      error: result.error,
      message: result.message,
      distanceMeters: "distanceMeters" in result ? result.distanceMeters : undefined,
      radiusMeters: "radiusMeters" in result ? result.radiusMeters : undefined,
    });

    const status =
      result.error === "OUTSIDE_GEOFENCE" ||
      result.error === "SHIFT_ALREADY_COMPLETED" ||
      result.error === "NO_SCHEDULED_SHIFT" ||
      result.error.startsWith("VOUCH_")
        ? 422
        : result.error === "EMPLOYEE_NOT_FOUND" || result.error === "BRANCH_NOT_FOUND"
          ? 404
          : result.error === "BRANCH_NOT_ASSIGNED" || result.error === "EMPLOYEE_NOT_ACTIVE"
            ? 403
            : 400;

    return NextResponse.json(result, { status });
  }

  log.info("Mobile attendance punch recorded successfully", {
    employeeId: effectiveEmployeeId,
    branchId,
    direction,
    eventId: result.eventId,
    replayed: result.replayed,
  });

  return NextResponse.json(result, { status: 200 });
}
