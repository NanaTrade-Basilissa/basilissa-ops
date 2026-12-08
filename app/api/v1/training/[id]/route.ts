import { NextResponse, type NextRequest } from "next/server";
import { authenticateTrainingMobileRequest } from "../auth";
import { prisma } from "@/lib/platform/prisma";
import {
  checkTrainingQuizGate,
  hashInvitationToken,
  issueInvitation,
} from "@/lib/modules/assessments/server";
import { resolveStorageUrl } from "@/lib/platform/r2";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authenticateTrainingMobileRequest(request, "training-course-detail");
  if (!auth.ok) {
    return auth.response;
  }

  const { id: courseId } = await params;
  const isRetake = request.nextUrl.searchParams.get("retake") === "true";

  try {
    const assignment = await prisma.trainingAssignment.findUnique({
      where: {
        courseId_employeeId: {
          courseId,
          employeeId: auth.employeeId,
        },
      },
      include: {
        course: {
          include: {
            materials: {
              orderBy: { order: "asc" },
              include: {
                assessment: {
                  select: {
                    id: true,
                    title: true,
                    publicLinkToken: true,
                  },
                },
              },
            },
            quizAssessment: {
              select: {
                id: true,
                title: true,
                description: true,
                publicLinkToken: true,
                publicLinkEnabled: true,
                secondsPerQuestion: true,
                oneQuestionAtATime: true,
                enforceAppSwitchLimit: true,
                blockCopySelect: true,
              },
            },
          },
        },
        progress: true,
      },
    });

    if (!assignment) {
      return NextResponse.json(
        { ok: false, error: "COURSE_NOT_ASSIGNED", message: "This course is not assigned to you." },
        { status: 404 }
      );
    }

    let quizAttemptToken = assignment.quizAttemptToken;
    let quizUrl: string | null = null;
    let quizGate:
      | {
          blocked: false;
        }
      | {
          blocked: true;
          reason: string;
          message: string;
          attemptsCount: number;
          maxAttempts: number;
          nextAllowedAt?: string;
          pendingMaterials?: { id: string; title: string; type: string }[];
        } = { blocked: false };

    if (assignment.course.quizAssessment) {
      const assessmentId = assignment.course.quizAssessment.id;
      const gateResult = await checkTrainingQuizGate(auth.employeeId, assessmentId);
      if (!gateResult.ok) {
        quizGate = {
          blocked: true,
          reason: gateResult.reason,
          message: gateResult.message,
          attemptsCount: gateResult.gateInfo.attemptsCount,
          maxAttempts: gateResult.gateInfo.maxAttempts,
          nextAllowedAt: gateResult.gateInfo.nextAllowedAt,
          pendingMaterials: gateResult.gateInfo.pendingMaterials,
        };
      }

      let needsNewAttempt = !quizGate.blocked && (isRetake || !quizAttemptToken);

      if (quizAttemptToken && !isRetake && !quizGate.blocked) {
        const existing = await prisma.assessmentInvitation.findUnique({
          where: { tokenHash: hashInvitationToken(quizAttemptToken) },
          select: {
            revokedAt: true,
            response: { select: { submittedAt: true } },
          },
        });

        // If existing attempt was already submitted, or revoked, need a new attempt unless passed
        if (!existing || existing.revokedAt || existing.response?.submittedAt) {
          needsNewAttempt = !assignment.quizPassed;
        }
      }

      if (needsNewAttempt) {
        const emp = await prisma.employee.findUnique({
          where: { id: auth.employeeId },
          select: { firstName: true, lastName: true, phone: true, email: true },
        });

        const empName = emp ? `${emp.firstName} ${emp.lastName}`.trim() : "Staff Member";

        const outcome = await issueInvitation(
          {
            assessmentId,
            employeeId: auth.employeeId,
            name: empName,
            email: emp?.email ?? null,
            isPublic: false,
          },
          { userId: null, email: null, role: null }
        );

        if (outcome.ok) {
          quizAttemptToken = outcome.invitation.token;
          await prisma.$transaction([
            prisma.assessmentInvitation.update({
              where: { id: outcome.invitation.invitationId },
              data: { openedAt: new Date() },
            }),
            prisma.assessmentResponse.create({
              data: {
                invitationId: outcome.invitation.invitationId,
                declaredName: empName,
                declaredEmail: emp?.email ?? null,
                declaredPhone: emp?.phone ?? null,
              },
            }),
            prisma.trainingAssignment.update({
              where: { id: assignment.id },
              data: { quizAttemptToken: outcome.invitation.token },
            }),
          ]);
        }
      }

      if (quizAttemptToken) {
        quizUrl = `/assessment/${encodeURIComponent(quizAttemptToken)}`;
      } else if (assignment.course.quizAssessment.publicLinkToken) {
        quizUrl = `/assessment/public/${assignment.course.quizAssessment.publicLinkToken}`;
      }
    }

    const progressMap = new Map(assignment.progress.map((p) => [p.materialId, p]));
    const totalMaterialsCount = assignment.course.materials.length;
    const completedMaterialsCount = assignment.course.materials.filter(
      (m) => progressMap.get(m.id)?.isCompleted
    ).length;
    const progressPercent =
      totalMaterialsCount > 0
        ? Math.round((completedMaterialsCount / totalMaterialsCount) * 100)
        : 0;

    return NextResponse.json({
      ok: true,
      assignment: {
        id: assignment.id,
        status: assignment.status,
        dueAt: assignment.dueAt,
        startedAt: assignment.startedAt,
        completedAt: assignment.completedAt,
        progressPercent,
        quizScore: assignment.quizScore,
        quizPassed: assignment.quizPassed,
        quizAttemptsCount: assignment.quizAttemptsCount,
        maxQuizAttempts: assignment.course.maxQuizAttempts,
        nextQuizAllowedAt: assignment.nextQuizAllowedAt,
        quizLockedAt: assignment.quizLockedAt,
        quizGate,
      },
      course: {
        id: assignment.course.id,
        title: assignment.course.title,
        description: assignment.course.description,
        category: assignment.course.category,
        estimatedMinutes: assignment.course.estimatedMinutes,
        isMandatory: assignment.course.isMandatory,
        quizAssessmentId: assignment.course.quizAssessmentId,
        passScorePercent: assignment.course.passScorePercent ?? 80,
        quizAssessment: assignment.course.quizAssessment
          ? {
              id: assignment.course.quizAssessment.id,
              title: assignment.course.quizAssessment.title,
              description: assignment.course.quizAssessment.description,
              publicLinkToken: assignment.course.quizAssessment.publicLinkToken,
              quizUrl,
              secondsPerQuestion: assignment.course.quizAssessment.secondsPerQuestion,
              oneQuestionAtATime:
                assignment.course.quizAssessment.oneQuestionAtATime ||
                assignment.course.quizAssessment.secondsPerQuestion !== null,
              enforceAppSwitchLimit: assignment.course.quizAssessment.enforceAppSwitchLimit,
              blockCopySelect: assignment.course.quizAssessment.blockCopySelect,
            }
          : null,
        materials: await Promise.all(
          assignment.course.materials.map(async (m) => {
            const prog = progressMap.get(m.id);
            const materialQuizUrl =
              m.type === "ASSESSMENT"
                ? m.assessmentId && m.assessmentId === assignment.course.quizAssessmentId && quizUrl
                  ? quizUrl
                  : m.assessment?.publicLinkToken
                  ? `/assessment/public/${m.assessment.publicLinkToken}`
                  : null
                : null;
            const activeUrl =
              m.type === "ASSESSMENT"
                ? materialQuizUrl ?? ""
                : !m.fileUrl
                ? ""
                : await resolveStorageUrl(m.fileUrl, m.fileKey);
            return {
              id: m.id,
              title: m.title,
              description: m.description,
              type: m.type,
              fileUrl: activeUrl,
              fileSize: m.fileSize,
              mimeType: m.mimeType,
              durationSeconds: m.durationSeconds,
              assessmentId: m.assessmentId,
              passScorePercent: m.passScorePercent,
              quizUrl: materialQuizUrl,
              order: m.order,
              isCompleted: prog?.isCompleted ?? false,
              watchedSeconds: prog?.watchedSeconds ?? 0,
            };
          })
        ),
      },
    });
  } catch (error) {
    console.error("Failed to load course details:", error);
    return NextResponse.json(
      { ok: false, error: "COURSE_FETCH_FAILED", message: "Failed to load course details." },
      { status: 500 }
    );
  }
}
