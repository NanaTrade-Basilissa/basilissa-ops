import { NextResponse, type NextRequest } from "next/server";
import { authenticateChatRequest, joinPublicChannel } from "@/lib/modules/chat/service";

/**
 * POST /api/v1/chat/conversations/[id]/join
 * Enrolls the authenticated employee into an existing public channel.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    const channel = await joinPublicChannel(auth.employeeId, id);
    return NextResponse.json({ ok: true, channel });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, message: err?.message || "Could not join channel." },
      { status: 400 },
    );
  }
}
