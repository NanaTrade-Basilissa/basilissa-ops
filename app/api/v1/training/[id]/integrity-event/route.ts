import { NextResponse, type NextRequest } from "next/server";
import { authenticateTrainingMobileRequest } from "../../auth";
import { prisma } from "@/lib/platform/prisma";
import { recordIntegrityEvent } from "@/lib/modules/assessments/server";
import type { IntegrityEventType } from "@/lib/modules/assessments/exam-utils";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateTrainingMobileRequest(request, "training-integrity");
  if (!auth.ok) {
    return auth.response;
  }

  const { id: courseId } = await params;

  try {
    const body = (await request.json().catch(() => null)) as {
      type?: string;
      leftAt?: string;
      returnedAt?: string;
      durationMs?: number;
      questionIndex?: number;
    } | null;

    const eventType: IntegrityEventType | null =
      body?.type === "APP_SWITCH" || body?.type === "SCREENSHOT_DETECTED" ? body.type : null;

    if (!eventType) {
      return NextResponse.json(
        { ok: false, error: "INVALID_EVENT_TYPE", message: "Invalid integrity event type." },
        { status: 400 },
      );
    }

    const assignment = await prisma.trainingAssignment.findUnique({
      where: {
        courseId_employeeId: {
          courseId,
          employeeId: auth.employeeId,
        },
      },
      select: { quizAttemptToken: true },
    });

    if (!assignment?.quizAttemptToken) {
      return NextResponse.json(
        { ok: true, appSwitchCount: 0, autoSubmitted: false },
      );
    }

    const result = await recordIntegrityEvent(assignment.quizAttemptToken, {
      type: eventType,
      leftAt: typeof body?.leftAt === "string" ? body.leftAt : new Date().toISOString(),
      returnedAt: typeof body?.returnedAt === "string" ? body.returnedAt : undefined,
      durationMs: typeof body?.durationMs === "number" ? body.durationMs : undefined,
      questionIndex: typeof body?.questionIndex === "number" ? body.questionIndex : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to record training integrity event:", error);
    return NextResponse.json(
      { ok: false, error: "INTEGRITY_EVENT_FAILED", message: "Failed to record integrity event." },
      { status: 500 },
    );
  }
}
