import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { requirePermission } from "@/lib/modules/identity/server";
import { getEnv } from "@/lib/platform/env";

export async function GET(request: NextRequest) {
  await requirePermission("admin:access");

  const staffVoiceUrl = `${getEnv().NEXT_PUBLIC_APP_URL}/staff-voice`;
  const png = await QRCode.toBuffer(staffVoiceUrl, {
    type: "png",
    width: 640,
    margin: 2,
    color: { dark: "#18181b", light: "#ffffff" },
  });

  const download = request.nextUrl.searchParams.get("download") === "1";
  const filename = "basilissa-staff-voice-qr.png";

  return new NextResponse(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=0, must-revalidate",
      ...(download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
    },
  });
}
