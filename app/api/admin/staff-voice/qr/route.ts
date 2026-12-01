import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getEnv } from "@/lib/platform/env";

export async function GET(request: NextRequest) {
  await requirePermission("admin:access");

  const surveyId = request.nextUrl.searchParams.get("surveyId");
  let targetUrl = `${getEnv().NEXT_PUBLIC_APP_URL}/staff-voice`;
  let filename = "basilissa-staff-voice-qr.png";

  if (surveyId) {
    const survey = await prisma.employeeFeedbackSurvey.findUnique({
      where: { id: surveyId },
      select: { slug: true },
    });
    if (survey) {
      targetUrl = `${getEnv().NEXT_PUBLIC_APP_URL}/staff-voice/${survey.slug}`;
      filename = `${survey.slug}-qr.png`;
    }
  }

  const png = await QRCode.toBuffer(targetUrl, {
    type: "png",
    width: 640,
    margin: 2,
    color: { dark: "#18181b", light: "#ffffff" },
  });

  const download = request.nextUrl.searchParams.get("download") === "1";

  return new NextResponse(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=0, must-revalidate",
      ...(download ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}),
    },
  });
}
