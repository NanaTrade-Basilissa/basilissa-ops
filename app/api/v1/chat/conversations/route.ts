import { NextResponse, type NextRequest } from "next/server";
import {
  authenticateChatRequest,
  createChannelConversation,
  getOrCreateDirectConversation,
  listEmployeeConversations,
} from "@/lib/modules/chat/service";

/**
 * GET /api/v1/chat/conversations
 * Lists the employee's channels, direct messages, and total unread count.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const data = await listEmployeeConversations(auth.employeeId);
    return NextResponse.json({ ok: true, ...data });
  } catch (err) {
    console.error("Chat conversations GET error:", err);
    return NextResponse.json(
      { ok: false, message: "Could not load conversations." },
      { status: 500 },
    );
  }
}

/**
 * POST /api/v1/chat/conversations
 * Creates a new channel ({ type: "CHANNEL", name, memberIds })
 * or opens/creates a 1-on-1 DM ({ type: "DIRECT", targetEmployeeId }).
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json().catch(() => ({}))) as {
      type?: "CHANNEL" | "DIRECT";
      name?: string;
      description?: string;
      memberIds?: string[];
      isPublic?: boolean;
      targetEmployeeId?: string;
    };

    if (body.type === "DIRECT") {
      if (!body.targetEmployeeId) {
        return NextResponse.json(
          { ok: false, message: "targetEmployeeId is required." },
          { status: 400 },
        );
      }
      const conversation = await getOrCreateDirectConversation(
        auth.employeeId,
        body.targetEmployeeId,
      );
      return NextResponse.json({ ok: true, conversation });
    }

    const conversation = await createChannelConversation(auth.employeeId, {
      name: body.name,
      description: body.description,
      memberIds: Array.isArray(body.memberIds) ? body.memberIds : [],
      isPublic: body.isPublic ?? true,
    });

    return NextResponse.json({ ok: true, conversation });
  } catch (err: any) {
    console.error("Chat conversations POST error:", err);
    return NextResponse.json(
      { ok: false, message: err?.message || "Could not create conversation." },
      { status: 400 },
    );
  }
}
