import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateChatRequest,
  listConversationMessages,
  sendConversationMessage,
} from "@/lib/modules/chat/service";

/**
 * GET /api/v1/chat/conversations/[id]/messages?after=<ISO>
 * Loads messages in a conversation (optionally only newer than `after`) and marks as read.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    const after = request.nextUrl.searchParams.get("after");
    const result = await listConversationMessages(auth.employeeId, id, after);
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, message: "You do not have access to this conversation." },
        { status: 403 },
      );
    }
    return NextResponse.json({ ok: true, messages: result.messages });
  } catch (err) {
    console.error("Chat messages GET error:", err);
    return NextResponse.json(
      { ok: false, message: "Could not load messages." },
      { status: 500 },
    );
  }
}

/**
 * POST /api/v1/chat/conversations/[id]/messages
 * Sends a message (with optional replyToId) and triggers FCM push notifications.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      body?: string;
      replyToId?: string | null;
    };

    const message = await sendConversationMessage(auth.employeeId, id, {
      body: body.body ?? "",
      replyToId: body.replyToId ?? null,
    });

    return NextResponse.json({ ok: true, message });
  } catch (err: any) {
    console.error("Chat messages POST error:", err);
    return NextResponse.json(
      { ok: false, message: err?.message || "Could not send message." },
      { status: 400 },
    );
  }
}
