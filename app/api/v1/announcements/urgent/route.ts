import { NextResponse, type NextRequest } from "next/server";
import { getActiveUrgentBanners } from "@/lib/modules/announcements/server";
import { authenticateInboxRequest } from "../../notifications/auth";

/**
 * GET /api/v1/announcements/urgent: active urgent banners for this employee's
 * swipeable hero carousel. Returns both `banners` (array, newest first) and
 * `banner` (first item or null) for backward compatibility with older app builds.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateInboxRequest(request, "banner");
  if (!auth.ok) return auth.response;
  const banners = await getActiveUrgentBanners(auth.employeeId);
  return NextResponse.json({
    ok: true,
    banner: banners[0] ?? null,
    banners,
  });
}
