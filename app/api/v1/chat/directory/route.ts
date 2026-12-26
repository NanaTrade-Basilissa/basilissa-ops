import { NextResponse, type NextRequest } from "next/server";
import { authenticateChatRequest, listChatDirectory } from "@/lib/modules/chat/service";

/**
 * GET /api/v1/chat/directory
 * Returns discoverable public channels (not yet joined) and active employees with roles.
 */
export async function GET(request: NextRequest) {
  const auth = await authenticateChatRequest(request);
  if (!auth.ok) return auth.response;

  try {
    const data = await listChatDirectory(auth.employeeId);
    return NextResponse.json({ ok: true, ...data });
  } catch (err) {
    console.error("Chat directory GET error:", err);
    return NextResponse.json(
      { ok: false, message: "Could not load chat directory." },
      { status: 500 },
    );
  }
}
