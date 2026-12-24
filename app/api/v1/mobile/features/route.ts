import { NextResponse, type NextRequest } from "next/server";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { getMobileFeatureFlags } from "@/lib/platform/features";

/**
 * GET /api/v1/mobile/features
 * Returns server-controlled feature flags for the authenticated mobile app.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

  const verification = await verifyActiveDeviceSession(bearerToken);
  if (!verification.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: verification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
        message: verification.message,
      },
      { status: 401 },
    );
  }

  return NextResponse.json({
    ok: true,
    features: await getMobileFeatureFlags(),
  });
}
