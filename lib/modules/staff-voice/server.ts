import "server-only";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import type { Actor } from "@/lib/modules/identity/authorization";
import { DEFAULT_STAFF_VOICE_QUESTIONS } from "./constants";

export const DEFAULT_SURVEY_ID = "sv_default_basilissa";
export const DEFAULT_SURVEY_SLUG = "basilissa-staff-voice";

export function isSuperAdmin(actor: Actor): boolean {
  return actor.assignments.some((a) => a.role === Role.SUPER_ADMIN);
}

export function slugifySurveyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "staff-feedback";
}

/**
 * Ensures the default Basilissa Staff Voice survey and its 7 questions exist.
 */
export async function ensureDefaultStaffVoiceSurvey() {
  let survey = await prisma.employeeFeedbackSurvey.findUnique({
    where: { slug: DEFAULT_SURVEY_SLUG },
  });

  if (!survey) {
    survey = await prisma.employeeFeedbackSurvey.create({
      data: {
        id: DEFAULT_SURVEY_ID,
        slug: DEFAULT_SURVEY_SLUG,
        title: "Basilissa Staff Voice",
        description:
          "At Basilissa, our people come first. We want to hear honestly how things are going for you. This form is anonymous. Your name is not required, and no one at your branch will see your answers.",
        status: "PUBLISHED",
        publishedAt: new Date(),
      },
    });
  }

  const questionCount = await prisma.employeeFeedbackQuestion.count({
    where: { surveyId: survey.id },
  });

  if (questionCount === 0) {
    await prisma.employeeFeedbackQuestion.createMany({
      data: DEFAULT_STAFF_VOICE_QUESTIONS.map((q) => ({
        surveyId: survey.id,
        order: q.order,
        shortLabel: q.shortLabel,
        type: q.type,
        isRequired: q.isRequired,
        text: q.text,
        isActive: true,
      })),
    });
  }

  return survey;
}

/**
 * Sidebar gate: true if the user is a Super Admin OR is explicitly listed as
 * an authorized viewer on at least one Staff Voice survey.
 */
export async function canAccessStaffVoiceSection(actor: Actor): Promise<boolean> {
  if (isSuperAdmin(actor)) return true;
  const count = await prisma.employeeFeedbackViewer.count({
    where: { userId: actor.userId },
  });
  return count > 0;
}

/**
 * Per-survey allowlist check:
 * - If at least one viewer is configured on this survey, ONLY users in that
 *   survey's `employee_feedback_viewers` list can read its responses.
 * - If 0 viewers are configured yet, ONLY SUPER_ADMIN can view/configure it.
 */
export async function getSurveyAccess(
  actor: Actor,
  surveyId: string,
): Promise<{
  canViewResponses: boolean;
  canManage: boolean;
  viewerCount: number;
}> {
  const viewers = await prisma.employeeFeedbackViewer.findMany({
    where: { surveyId },
    select: { userId: true },
  });

  const superAdmin = isSuperAdmin(actor);
  const inAllowlist = viewers.some((v) => v.userId === actor.userId);
  const viewerCount = viewers.length;

  const canViewResponses = viewerCount > 0 ? inAllowlist : superAdmin;
  const canManage = superAdmin || inAllowlist;

  return { canViewResponses, canManage, viewerCount };
}

/**
 * Lists Staff Voice surveys visible to `actor` with search, status filter, and
 * pagination matching `listAssessmentsPaginated`.
 */
export async function listStaffVoiceSurveysPaginated(
  actor: Actor,
  options: {
    search?: string;
    status?: "DRAFT" | "PUBLISHED" | "CLOSED";
    page?: number;
    pageSize?: number;
  } = {},
) {
  await ensureDefaultStaffVoiceSurvey();

  const superAdmin = isSuperAdmin(actor);
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 20));
  const search = options.search?.trim();

  const all = await prisma.employeeFeedbackSurvey.findMany({
    where: {
      ...(options.status ? { status: options.status } : {}),
      ...(search ? { title: { contains: search, mode: "insensitive" } } : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      viewers: { select: { userId: true } },
      _count: {
        select: {
          questions: { where: { isActive: true } },
          submissions: true,
          viewers: true,
        },
      },
    },
  });

  const visible = all.filter((s) => {
    if (s.viewers.length === 0) return superAdmin;
    return s.viewers.some((v) => v.userId === actor.userId);
  });

  const total = visible.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  const surveys = visible.slice(start, start + pageSize);

  return { surveys, total, totalPages, page, pageSize };
}

export async function getSurveyWorkspaceData(
  surveyId: string,
  filters: { branchId?: string; staffRole?: string },
) {
  const survey = await prisma.employeeFeedbackSurvey.findUnique({
    where: { id: surveyId },
  });
  if (!survey) return null;

  const [allQuestions, branches, submissions, viewers, allDashboardUsers, jobTitleRows] =
    await Promise.all([
      prisma.employeeFeedbackQuestion.findMany({
        where: { surveyId },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      }),
      prisma.branch.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.employeeFeedbackSubmission.findMany({
        where: {
          surveyId,
          ...(filters.branchId ? { branchId: filters.branchId } : {}),
          ...(filters.staffRole ? { staffRole: filters.staffRole } : {}),
        },
        orderBy: { submittedAt: "desc" },
        include: {
          branch: { select: { id: true, name: true } },
          answers: {
            include: {
              question: {
                select: { id: true, shortLabel: true, text: true, type: true, order: true },
              },
            },
            orderBy: { question: { order: "asc" } },
          },
        },
      }),
      prisma.employeeFeedbackViewer.findMany({
        where: { surveyId },
        select: { userId: true },
      }),
      prisma.user.findMany({
        where: { status: UserStatus.ACTIVE },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          customRole: { select: { name: true } },
          roleAssignments: {
            where: { validTo: null },
            select: { role: true },
          },
        },
      }),
      prisma.employee.findMany({
        where: { status: "ACTIVE", jobTitle: { not: null } },
        distinct: ["jobTitle"],
        select: { jobTitle: true },
        orderBy: { jobTitle: "asc" },
      }),
    ]);

  const roleSet = new Set<string>();
  for (const r of jobTitleRows) {
    const trimmed = r.jobTitle?.trim();
    if (trimmed) roleSet.add(trimmed);
  }
  for (const s of submissions) {
    if (s.staffRole) roleSet.add(s.staffRole);
  }
  const roles = [
    ...Array.from(roleSet)
      .filter((r) => r.toLowerCase() !== "other")
      .sort(),
    "Other",
  ];

  const activeQuestions = allQuestions.filter((q) => q.isActive);

  // Per-question analytics pertaining to THIS survey
  const questionAnalytics = activeQuestions.map((q) => {
    if (q.type === "RATING") {
      const dist: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      let sum = 0;
      let count = 0;
      for (const s of submissions) {
        const ans = s.answers.find((a) => a.questionId === q.id);
        if (ans?.score != null && ans.score >= 1 && ans.score <= 5) {
          dist[ans.score as 1 | 2 | 3 | 4 | 5] += 1;
          sum += ans.score;
          count += 1;
        }
      }
      return {
        id: q.id,
        type: "RATING" as const,
        label: q.shortLabel || q.text,
        text: q.text,
        count,
        avg: count > 0 ? Number((sum / count).toFixed(2)) : 0,
        distribution: dist,
        writtenReplies: [] as Array<{
          id: string;
          text: string;
          branchName: string;
          staffRole: string;
          submittedAt: Date;
        }>,
      };
    }

    const writtenReplies: Array<{
      id: string;
      text: string;
      branchName: string;
      staffRole: string;
      submittedAt: Date;
    }> = [];
    for (const s of submissions) {
      const ans = s.answers.find((a) => a.questionId === q.id);
      if (ans?.textResponse?.trim()) {
        writtenReplies.push({
          id: ans.id,
          text: ans.textResponse.trim(),
          branchName: s.branch?.name ?? "Unspecified Branch",
          staffRole: s.staffRole,
          submittedAt: s.submittedAt,
        });
      }
    }

    return {
      id: q.id,
      type: "TEXT" as const,
      label: q.shortLabel || q.text,
      text: q.text,
      count: writtenReplies.length,
      avg: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<1 | 2 | 3 | 4 | 5, number>,
      writtenReplies,
    };
  });

  // Per-branch summary
  const branchMap = new Map<string, { id: string; name: string; count: number }>();
  for (const s of submissions) {
    const bId = s.branch?.id ?? "unspecified";
    const bName = s.branch?.name ?? "Unspecified";
    const entry = branchMap.get(bId) ?? { id: bId, name: bName, count: 0 };
    entry.count += 1;
    branchMap.set(bId, entry);
  }
  const branchStats = [...branchMap.values()].sort((a, b) => b.count - a.count);

  const ratingStats = questionAnalytics.filter((q) => q.type === "RATING" && q.count > 0);
  const lowestArea = ratingStats.sort((a, b) => a.avg - b.avg)[0] ?? null;

  const writtenCount = submissions.filter((s) =>
    s.answers.some((a) => a.question.type === "TEXT" && a.textResponse?.trim()),
  ).length;

  return {
    survey,
    questions: activeQuestions,
    allQuestions,
    branches,
    roles,
    submissions,
    viewerUserIds: viewers.map((v) => v.userId),
    allDashboardUsers,
    questionAnalytics,
    branchStats,
    stats: {
      totalSubmissions: submissions.length,
      lowestArea,
      branchesRepresented: branchStats.length,
      writtenCount,
    },
  };
}
