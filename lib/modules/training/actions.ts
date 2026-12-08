"use server";

import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/platform/prisma";
import { auditActorFrom, requirePermission } from "@/lib/modules/identity/server";
import { recordAudit } from "@/lib/platform/audit";
import { deleteFromR2 } from "@/lib/platform/r2";
import { hashInvitationToken } from "@/lib/modules/assessments/server";
import { notifyTrainingAssignment } from "./notifications";
import type { TrainingMaterialType } from "@prisma/client";

export type ActionResponse<T = unknown> =
  | { success: true; data?: T; message?: string }
  | { success: false; error: string };

/**
 * Creates a new training course.
 */
export async function createCourseAction(formData: FormData): Promise<ActionResponse<{ id: string }>> {
  try {
    const actor = await requirePermission("training:create");
    if (!actor) return { success: false, error: "Unauthorized" };

    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim() || null;
    const category = String(formData.get("category") ?? "General").trim() || "General";
    const estimatedMinutes = parseInt(String(formData.get("estimatedMinutes") ?? "15"), 10) || 15;
    const isMandatory = formData.get("isMandatory") === "true" || formData.get("isMandatory") === "on";
    const dueDaysRaw = formData.get("dueDays");
    const dueDays = dueDaysRaw ? parseInt(String(dueDaysRaw), 10) : null;
    const targetAll = formData.get("targetAll") !== "false";
    const coverImageUrl = String(formData.get("coverImageUrl") ?? "").trim() || null;
    const quizAssessmentId = String(formData.get("quizAssessmentId") ?? "").trim() || null;
    const passScorePercentRaw = formData.get("passScorePercent");
    const passScorePercent = passScorePercentRaw ? parseInt(String(passScorePercentRaw), 10) : 80;
    const maxQuizAttemptsRaw = formData.get("maxQuizAttempts");
    const maxQuizAttempts = maxQuizAttemptsRaw !== null && maxQuizAttemptsRaw !== "" ? Math.max(0, parseInt(String(maxQuizAttemptsRaw), 10) || 0) : 3;
    const quizCooldownHoursRaw = formData.get("quizCooldownHours");
    const quizCooldownHours = quizCooldownHoursRaw !== null && quizCooldownHoursRaw !== "" ? Math.max(0, parseInt(String(quizCooldownHoursRaw), 10) || 0) : 24;
    const requireMaterialsReviewOnFail = formData.get("requireMaterialsReviewOnFail") !== "false";

    if (!title) {
      return { success: false, error: "Course title is required." };
    }

    if (quizAssessmentId) {
      const assessment = await prisma.assessment.findUnique({
        where: { id: quizAssessmentId },
        select: { id: true, publicLinkToken: true, publicLinkEnabled: true },
      });
      if (assessment && (!assessment.publicLinkToken || !assessment.publicLinkEnabled)) {
        await prisma.assessment.update({
          where: { id: quizAssessmentId },
          data: {
            publicLinkEnabled: true,
            publicLinkToken: assessment.publicLinkToken || randomBytes(24).toString("base64url"),
          },
        });
      }
    }

    const course = await prisma.trainingCourse.create({
      data: {
        title,
        description,
        category,
        estimatedMinutes,
        isMandatory,
        dueDays,
        targetAll,
        coverImageUrl,
        quizAssessmentId,
        passScorePercent,
        maxQuizAttempts,
        quizCooldownHours,
        requireMaterialsReviewOnFail,
        createdById: actor.userId,
      },
      select: { id: true },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_created",
      entityType: "TrainingCourse",
      entityId: course.id,
      after: { title, category, isMandatory, estimatedMinutes, targetAll },
    });

    revalidatePath("/admin/training");
    return { success: true, data: { id: course.id } };
  } catch (error) {
    console.error("createCourseAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to create course" };
  }
}

/**
 * Updates an existing training course's metadata.
 */
export async function updateCourseAction(courseId: string, formData: FormData): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:update");
    if (!actor) return { success: false, error: "Unauthorized" };

    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim() || null;
    const category = String(formData.get("category") ?? "General").trim() || "General";
    const estimatedMinutes = parseInt(String(formData.get("estimatedMinutes") ?? "15"), 10) || 15;
    const isMandatory = formData.get("isMandatory") === "true" || formData.get("isMandatory") === "on";
    const dueDaysRaw = formData.get("dueDays");
    const dueDays = dueDaysRaw ? parseInt(String(dueDaysRaw), 10) : null;
    const targetAll = formData.get("targetAll") !== "false";
    const coverImageUrl = String(formData.get("coverImageUrl") ?? "").trim() || null;
    const quizAssessmentId = String(formData.get("quizAssessmentId") ?? "").trim() || null;
    const passScorePercentRaw = formData.get("passScorePercent");
    const passScorePercent = passScorePercentRaw ? parseInt(String(passScorePercentRaw), 10) : 80;
    const maxQuizAttemptsRaw = formData.get("maxQuizAttempts");
    const maxQuizAttempts = maxQuizAttemptsRaw !== null && maxQuizAttemptsRaw !== "" ? Math.max(0, parseInt(String(maxQuizAttemptsRaw), 10) || 0) : 3;
    const quizCooldownHoursRaw = formData.get("quizCooldownHours");
    const quizCooldownHours = quizCooldownHoursRaw !== null && quizCooldownHoursRaw !== "" ? Math.max(0, parseInt(String(quizCooldownHoursRaw), 10) || 0) : 24;
    const requireMaterialsReviewOnFail = formData.get("requireMaterialsReviewOnFail") !== "false";

    if (!title) {
      return { success: false, error: "Course title is required." };
    }

    if (quizAssessmentId) {
      const assessment = await prisma.assessment.findUnique({
        where: { id: quizAssessmentId },
        select: { id: true, publicLinkToken: true, publicLinkEnabled: true },
      });
      if (assessment && (!assessment.publicLinkToken || !assessment.publicLinkEnabled)) {
        await prisma.assessment.update({
          where: { id: quizAssessmentId },
          data: {
            publicLinkEnabled: true,
            publicLinkToken: assessment.publicLinkToken || randomBytes(24).toString("base64url"),
          },
        });
      }
    }

    const before = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { title: true, category: true, isMandatory: true, estimatedMinutes: true, dueDays: true, passScorePercent: true },
    });

    await prisma.trainingCourse.update({
      where: { id: courseId },
      data: {
        title,
        description,
        category,
        estimatedMinutes,
        isMandatory,
        dueDays,
        targetAll,
        coverImageUrl,
        quizAssessmentId,
        passScorePercent,
        maxQuizAttempts,
        quizCooldownHours,
        requireMaterialsReviewOnFail,
      },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_updated",
      entityType: "TrainingCourse",
      entityId: courseId,
      before: before ?? undefined,
      after: { title, category, isMandatory, estimatedMinutes, dueDays, passScorePercent },
    });

    revalidatePath("/admin/training");
    revalidatePath(`/admin/training/${courseId}`);
    return { success: true };
  } catch (error) {
    console.error("updateCourseAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to update course" };
  }
}

/**
 * Adds an uploaded material (stored in Cloudflare R2) to a training course.
 */
export async function addCourseMaterialAction({
  courseId,
  title,
  description,
  type,
  fileUrl,
  fileKey,
  fileSize,
  mimeType,
  durationSeconds,
}: {
  courseId: string;
  title: string;
  description?: string;
  type: TrainingMaterialType;
  fileUrl: string;
  fileKey: string;
  fileSize?: number;
  mimeType?: string;
  durationSeconds?: number;
}): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:update");
    if (!actor) return { success: false, error: "Unauthorized" };

    const highestOrder = await prisma.trainingMaterial.findFirst({
      where: { courseId },
      orderBy: { order: "desc" },
      select: { order: true },
    });

    const nextOrder = (highestOrder?.order ?? -1) + 1;

    const material = await prisma.trainingMaterial.create({
      data: {
        courseId,
        title,
        description: description || null,
        type,
        fileUrl,
        fileKey,
        fileSize: fileSize || null,
        mimeType: mimeType || null,
        durationSeconds: durationSeconds || null,
        order: nextOrder,
      },
      select: { id: true },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.material_added",
      entityType: "TrainingCourse",
      entityId: courseId,
      after: { materialId: material.id, title, type },
    });

    revalidatePath(`/admin/training/${courseId}`);
    return { success: true };
  } catch (error) {
    console.error("addCourseMaterialAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to add material" };
  }
}

/**
 * Attaches an existing Assessment directly as a TrainingMaterial item of type ASSESSMENT.
 * Supports attaching multiple assessments per course in any order alongside videos/PDFs.
 */
export async function attachAssessmentMaterialAction({
  courseId,
  assessmentId,
  title,
  description,
  passScorePercent,
}: {
  courseId: string;
  assessmentId: string;
  title?: string;
  description?: string;
  passScorePercent?: number;
}): Promise<ActionResponse<{ id: string }>> {
  try {
    const actor = await requirePermission("training:update");
    if (!actor) return { success: false, error: "Unauthorized" };

    const assessment = await prisma.assessment.findFirst({
      where: { id: assessmentId, deletedAt: null },
      select: { id: true, title: true, description: true, publicLinkToken: true, publicLinkEnabled: true },
    });
    if (!assessment) {
      return { success: false, error: "Selected assessment not found." };
    }

    // Ensure public link token exists so mobile fallback links always work
    if (!assessment.publicLinkToken || !assessment.publicLinkEnabled) {
      await prisma.assessment.update({
        where: { id: assessment.id },
        data: {
          publicLinkEnabled: true,
          publicLinkToken: assessment.publicLinkToken || randomBytes(24).toString("base64url"),
        },
      });
    }

    const highestOrder = await prisma.trainingMaterial.findFirst({
      where: { courseId },
      orderBy: { order: "desc" },
      select: { order: true },
    });
    const nextOrder = (highestOrder?.order ?? -1) + 1;

    const finalTitle = title?.trim() || assessment.title;
    const finalDesc = description?.trim() || assessment.description || null;
    const finalPass =
      passScorePercent !== undefined && !Number.isNaN(passScorePercent)
        ? Math.min(100, Math.max(1, passScorePercent))
        : 80;

    const material = await prisma.trainingMaterial.create({
      data: {
        courseId,
        title: finalTitle,
        description: finalDesc,
        type: "ASSESSMENT",
        fileUrl: "",
        fileKey: "",
        assessmentId: assessment.id,
        passScorePercent: finalPass,
        order: nextOrder,
      },
      select: { id: true },
    });

    // Backward-compatibility: if the course has no legacy quizAssessmentId yet,
    // link this assessment so older installed mobile builds still surface it.
    const course = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { quizAssessmentId: true },
    });
    if (course && !course.quizAssessmentId) {
      await prisma.trainingCourse.update({
        where: { id: courseId },
        data: {
          quizAssessmentId: assessment.id,
          passScorePercent: finalPass,
        },
      });
    }

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.material_added",
      entityType: "TrainingCourse",
      entityId: courseId,
      after: { materialId: material.id, title: finalTitle, type: "ASSESSMENT", assessmentId: assessment.id },
    });

    revalidatePath(`/admin/training/${courseId}`);
    return { success: true, data: { id: material.id }, message: `Attached "${finalTitle}".` };
  } catch (error) {
    console.error("attachAssessmentMaterialAction error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to attach assessment",
    };
  }
}

/**
 * Persists a new drag-and-drop display order for a course's materials.
 * Uses a two-pass update inside a transaction to avoid colliding with @@unique([courseId, order]).
 */
export async function reorderCourseMaterialsAction({
  courseId,
  orderedMaterialIds,
}: {
  courseId: string;
  orderedMaterialIds: string[];
}): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:update");
    if (!actor) return { success: false, error: "Unauthorized" };

    if (orderedMaterialIds.length === 0) {
      return { success: true };
    }

    const existing = await prisma.trainingMaterial.findMany({
      where: { courseId },
      select: { id: true },
    });
    const validIds = new Set(existing.map((m) => m.id));
    const filtered = orderedMaterialIds.filter((id) => validIds.has(id));
    if (filtered.length !== existing.length) {
      return { success: false, error: "Material list is out of date. Please refresh and try again." };
    }

    await prisma.$transaction(async (tx) => {
      // Pass 1: move to temporary non-colliding offsets
      for (let i = 0; i < filtered.length; i++) {
        await tx.trainingMaterial.update({
          where: { id: filtered[i] },
          data: { order: 10000 + i },
        });
      }
      // Pass 2: assign final 0..N-1 sequence
      for (let i = 0; i < filtered.length; i++) {
        await tx.trainingMaterial.update({
          where: { id: filtered[i] },
          data: { order: i },
        });
      }
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.materials_reordered",
      entityType: "TrainingCourse",
      entityId: courseId,
      after: { orderedMaterialIds: filtered },
    });

    revalidatePath(`/admin/training/${courseId}`);
    return { success: true, message: "Material order updated." };
  } catch (error) {
    console.error("reorderCourseMaterialsAction error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to reorder materials",
    };
  }
}

/**
 * Removes a material from a course and deletes its asset from Cloudflare R2.
 */
export async function removeCourseMaterialAction(materialId: string): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:update");
    if (!actor) return { success: false, error: "Unauthorized" };

    const material = await prisma.trainingMaterial.findUnique({
      where: { id: materialId },
      select: { id: true, courseId: true, title: true, type: true, fileKey: true },
    });

    if (!material) {
      return { success: false, error: "Material not found" };
    }

    // 1. Delete from database
    await prisma.trainingMaterial.delete({
      where: { id: materialId },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.material_removed",
      entityType: "TrainingCourse",
      entityId: material.courseId,
      before: { materialId: material.id, title: material.title, type: material.type },
    });

    // 2. Delete from Cloudflare R2
    if (material.fileKey && !material.fileKey.startsWith("local/")) {
      await deleteFromR2(material.fileKey).catch((err) => {
        console.warn("Failed to delete R2 object:", err);
      });
    }

    revalidatePath(`/admin/training/${material.courseId}`);
    return { success: true };
  } catch (error) {
    console.error("removeCourseMaterialAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to remove material" };
  }
}

/**
 * Publishes a training course and auto-generates assignments for target employees.
 */
export async function publishCourseAction(courseId: string): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:publish");
    if (!actor) return { success: false, error: "Unauthorized" };

    const course = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      include: {
        materials: true,
      },
    });

    if (!course) return { success: false, error: "Course not found" };
    if (course.materials.length === 0) {
      return { success: false, error: "Cannot publish course without any training materials. Please upload at least one video, picture, or PDF." };
    }

    // Find target employees
    const employeeWhere: import("@prisma/client").Prisma.EmployeeWhereInput = {
      status: "ACTIVE",
    };

    if (!course.targetAll && course.targetBranchIds.length > 0) {
      employeeWhere.branchAssignments = {
        some: {
          branchId: { in: course.targetBranchIds },
          isPrimary: true,
        },
      };
    }

    const targetEmployees = await prisma.employee.findMany({
      where: employeeWhere,
      select: { id: true },
    });

    const now = new Date();
    const dueAt = course.dueDays ? new Date(now.getTime() + course.dueDays * 86400000) : null;

    await prisma.$transaction(async (tx) => {
      // 1. Update course status
      await tx.trainingCourse.update({
        where: { id: courseId },
        data: {
          status: "PUBLISHED",
          publishedAt: now,
        },
      });

      // 2. Assign to target employees who don't already have this assignment
      for (const emp of targetEmployees) {
        await tx.trainingAssignment.upsert({
          where: {
            courseId_employeeId: {
              courseId,
              employeeId: emp.id,
            },
          },
          create: {
            courseId,
            employeeId: emp.id,
            status: "NOT_STARTED",
            assignedAt: now,
            dueAt,
          },
          update: {
            dueAt,
          },
        });
      }
    });

    // Multi-channel notifications: In-app inbox + Push notification + Email
    const targetEmployeeIds = targetEmployees.map((e) => e.id);
    notifyTrainingAssignment({
      courseId,
      courseTitle: course.title,
      employeeIds: targetEmployeeIds,
      dueAt,
      category: course.category,
      estimatedMinutes: course.estimatedMinutes,
    }).catch((err) => console.warn("Background training notice failed:", err));

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_published",
      entityType: "TrainingCourse",
      entityId: courseId,
      after: { title: course.title, status: "PUBLISHED", assignedCount: targetEmployees.length },
    });

    revalidatePath("/admin/training");
    revalidatePath(`/admin/training/${courseId}`);
    return { success: true, message: `Course published and assigned to ${targetEmployees.length} employees.` };
  } catch (error) {
    console.error("publishCourseAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to publish course" };
  }
}

/**
 * Deletes or archives a training course.
 */
export async function deleteCourseAction(courseId: string): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:delete");
    if (!actor) return { success: false, error: "Unauthorized" };

    const existingCourse = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { title: true, category: true, status: true },
    });

    const materials = await prisma.trainingMaterial.findMany({
      where: { courseId },
      select: { fileKey: true },
    });

    // Delete course (cascades materials and assignments in DB)
    await prisma.trainingCourse.delete({
      where: { id: courseId },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_deleted",
      entityType: "TrainingCourse",
      entityId: courseId,
      before: existingCourse ?? undefined,
    });

    // Clean up R2 objects
    for (const m of materials) {
      if (m.fileKey && !m.fileKey.startsWith("local/")) {
        deleteFromR2(m.fileKey).catch(console.warn);
      }
    }

    revalidatePath("/admin/training");
    return { success: true };
  } catch (error) {
    console.error("deleteCourseAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to delete course" };
  }
}

/**
 * Changes status of a course to ARCHIVED or DRAFT.
 */
export async function updateCourseStatusAction(
  courseId: string,
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED"
): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:publish");
    if (!actor) return { success: false, error: "Unauthorized" };

    const before = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { title: true, status: true },
    });

    await prisma.trainingCourse.update({
      where: { id: courseId },
      data: { status },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.status_updated",
      entityType: "TrainingCourse",
      entityId: courseId,
      before: before ?? undefined,
      after: { title: before?.title, status },
    });

    revalidatePath("/admin/training");
    revalidatePath(`/admin/training/${courseId}`);
    return { success: true };
  } catch (error) {
    console.error("updateCourseStatusAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to update course status" };
  }
}

/**
 * Manually assigns employees to a course.
 */
export async function assignCourseEmployeesAction({
  courseId,
  employeeIds,
}: {
  courseId: string;
  employeeIds: string[];
}): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:assign");
    if (!actor) return { success: false, error: "Unauthorized" };

    const course = await prisma.trainingCourse.findUnique({
      where: { id: courseId },
      select: { title: true, dueDays: true, category: true, estimatedMinutes: true },
    });

    if (!course) return { success: false, error: "Course not found" };

    const now = new Date();
    const dueAt = course.dueDays ? new Date(now.getTime() + course.dueDays * 86400000) : null;

    for (const empId of employeeIds) {
      await prisma.trainingAssignment.upsert({
        where: {
          courseId_employeeId: {
            courseId,
            employeeId: empId,
          },
        },
        create: {
          courseId,
          employeeId: empId,
          status: "NOT_STARTED",
          assignedAt: now,
          dueAt,
        },
        update: {},
      });
    }

    // Multi-channel notifications: In-app inbox + Push notification + Email
    notifyTrainingAssignment({
      courseId,
      courseTitle: course.title,
      employeeIds,
      dueAt,
      category: course.category,
      estimatedMinutes: course.estimatedMinutes,
    }).catch((err) => console.warn("Background training notice failed:", err));

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_assigned",
      entityType: "TrainingCourse",
      entityId: courseId,
      after: { title: course.title, assignedCount: employeeIds.length },
    });

    revalidatePath(`/admin/training/${courseId}`);
    return { success: true, message: `Successfully assigned ${employeeIds.length} employee(s).` };
  } catch (error) {
    console.error("assignCourseEmployeesAction error:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to assign employees" };
  }
}

/**
 * Supervisor / HR action to reset a locked or failed employee's quiz attempts
 * and clear their cooldown so they can retry the course quiz.
 */
export async function resetTrainingQuizAttemptsAction(
  assignmentId: string,
): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:assign");
    if (!actor) return { success: false, error: "Unauthorized" };

    const assignment = await prisma.trainingAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
        course: { select: { id: true, title: true } },
      },
    });

    if (!assignment) {
      return { success: false, error: "Training assignment not found." };
    }

    const now = new Date();
    await prisma.trainingAssignment.update({
      where: { id: assignmentId },
      data: {
        quizAttemptsCount: 0,
        lastQuizFailedAt: null,
        nextQuizAllowedAt: null,
        quizLockedAt: null,
        quizAttemptToken: null,
        quizResetAt: now,
        quizResetById: actor.userId,
      },
    });

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.quiz_attempts_reset",
      entityType: "TrainingAssignment",
      entityId: assignmentId,
      before: {
        quizAttemptsCount: assignment.quizAttemptsCount,
        quizLockedAt: assignment.quizLockedAt,
        nextQuizAllowedAt: assignment.nextQuizAllowedAt,
      },
      after: {
        quizAttemptsCount: 0,
        quizLockedAt: null,
        nextQuizAllowedAt: null,
        employee: `${assignment.employee.firstName} ${assignment.employee.lastName} (${assignment.employee.employeeCode})`,
        courseTitle: assignment.course.title,
      },
    });

    revalidatePath(`/admin/training/${assignment.course.id}`);
    return {
      success: true,
      message: `Quiz attempts reset for ${assignment.employee.firstName} ${assignment.employee.lastName}.`,
    };
  } catch (error) {
    console.error("resetTrainingQuizAttemptsAction error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to reset quiz attempts",
    };
  }
}

/**
 * Unassigns an employee from a training course, removing their assignment
 * and revoking any unsubmitted quiz invitation token tied to it.
 */
export async function unassignCourseEmployeeAction(
  assignmentId: string,
): Promise<ActionResponse> {
  try {
    const actor = await requirePermission("training:assign");
    if (!actor) return { success: false, error: "Unauthorized" };

    const assignment = await prisma.trainingAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        course: { select: { id: true, title: true } },
      },
    });

    if (!assignment) {
      return { success: false, error: "Training assignment not found." };
    }

    await prisma.$transaction(async (tx) => {
      if (assignment.quizAttemptToken) {
        await tx.assessmentInvitation.updateMany({
          where: {
            tokenHash: hashInvitationToken(assignment.quizAttemptToken),
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
      }

      await tx.trainingAssignment.delete({
        where: { id: assignmentId },
      });
    });

    const empName = `${assignment.employee.firstName} ${assignment.employee.lastName}`.trim();

    await recordAudit({
      actor: auditActorFrom(actor),
      action: "training.course_unassigned",
      entityType: "TrainingAssignment",
      entityId: assignmentId,
      before: {
        courseId: assignment.course.id,
        courseTitle: assignment.course.title,
        employeeId: assignment.employee.id,
        employee: `${empName} (${assignment.employee.employeeCode})`,
        status: assignment.status,
        quizScore: assignment.quizScore,
        quizPassed: assignment.quizPassed,
      },
    });

    revalidatePath(`/admin/training/${assignment.course.id}`);
    revalidatePath("/admin/training");
    return {
      success: true,
      message: `Unassigned ${empName} from ${assignment.course.title}.`,
    };
  } catch (error) {
    console.error("unassignCourseEmployeeAction error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to unassign employee",
    };
  }
}

