import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/platform/prisma";
import { authenticateChatRequest } from "@/lib/modules/chat/service";

/**
 * POST /api/v1/chat/conversations/[id]/read
 * Updates the member's `lastReadAt` cursor to clear unread badges.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    await prisma.chatMember.updateMany({
      where: { conversationId: id, employeeId: auth.employeeId },
      data: { lastReadAt: new Date() },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Chat read POST error:", err);
    return NextResponse.json(
      { ok: false, message: "Could not mark conversation as read." },
      { status: 500 },
    );
  }
}
