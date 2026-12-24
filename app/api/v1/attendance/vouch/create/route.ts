import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createPeerVouch,
  verifyActiveDeviceSession,
} from "@/lib/modules/attendance/server";
import { rateLimit, getClientIp } from "@/lib/platform/rate-limit";

const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const createVouchSchema = z.object({
  branchId: z.string().min(1, "Branch ID is required"),
  deviceToken: z.string().optional(),
});

/**
 * POST /api/v1/attendance/vouch/create
 * Mints a 60-second single-use QR + BLE vouch token for an employee who is
 * already clocked in at the branch via GPS or Wi-Fi (no daisy-chaining).
 */
export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const limit = await rateLimit(`attendance-vouch-create:${ip}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "RATE_LIMITED", message: "Too many vouch requests. Please wait a moment." },
      { status: 429 },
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

  const parsed = createVouchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const tokenVerification = await verifyActiveDeviceSession(bearerToken || parsed.data.deviceToken);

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

  const result = await createPeerVouch(
    tokenVerification.payload.employeeId,
    parsed.data.branchId,
  );

  if (!result.ok) {
    const status = result.error === "BRANCH_NOT_FOUND" ? 404 : 422;
    return NextResponse.json(result, { status });
  }

  return NextResponse.json(result, { status: 200 });
}
