import "server-only";
import { Role, UserStatus } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import type { Actor } from "@/lib/modules/identity/authorization";
import { DEFAULT_STAFF_VOICE_QUESTIONS } from "./constants";

export function isSuperAdmin(actor: Actor): boolean {
  return actor.assignments.some((a) => a.role === Role.SUPER_ADMIN);
}

/**
 * Seeds the 7 default Basilissa Staff Voice questions if none exist yet.
 * Safe to call repeatedly — no-ops once any question exists.
 */
export async function ensureStaffVoiceQuestionsSeeded(): Promise<number> {
  const existingCount = await prisma.employeeFeedbackQuestion.count();
  if (existingCount > 0) return existingCount;

  await prisma.employeeFeedbackQuestion.createMany({
    data: DEFAULT_STAFF_VOICE_QUESTIONS.map((q) => ({
      order: q.order,
      shortLabel: q.shortLabel,
      type: q.type,
      isRequired: q.isRequired,
      text: q.text,
      isActive: true,
    })),
  });

  return DEFAULT_STAFF_VOICE_QUESTIONS.length;
}

/**
 * Determines whether `actor` can read Staff Voice responses.
 *
 * Strict per-user allowlist:
 * - If at least one viewer is configured in `employee_feedback_viewers`, ONLY
 *   users explicitly listed there can read responses (even other Admins/HR are
 *   blocked).
 * - If NO viewers have been configured yet, SUPER_ADMIN can access the page to
 *   configure who should see responses.
 */
export async function getStaffVoiceAccess(actor: Actor): Promise<{
  canViewResponses: boolean;
  canManageViewers: boolean;
  viewerCount: number;
}> {
  const viewers = await prisma.employeeFeedbackViewer.findMany({
    select: { userId: true },
  });

  const superAdmin = isSuperAdmin(actor);
  const inAllowlist = viewers.some((v) => v.userId === actor.userId);
  const viewerCount = viewers.length;

  const canViewResponses = viewerCount > 0 ? inAllowlist : superAdmin;
  const canManageViewers = superAdmin || inAllowlist;

  return { canViewResponses, canManageViewers, viewerCount };
}

export async function getStaffVoiceDashboardData(filters: {
  branchId?: string;
  staffRole?: string;
}) {
  await ensureStaffVoiceQuestionsSeeded();

  const [allQuestions, branches, submissions, viewers, allDashboardUsers, jobTitleRows] = await Promise.all([
    prisma.employeeFeedbackQuestion.findMany({
      orderBy: [{ order: "asc" }, { createdAt: "asc" }],
    }),
    prisma.branch.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.employeeFeedbackSubmission.findMany({
      where: {
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
        ...(filters.staffRole ? { staffRole: filters.staffRole } : {}),
      },
      orderBy: { submittedAt: "desc" },
      include: {
        branch: { select: { id: true, name: true } },
        answers: {
          include: {
            question: { select: { id: true, shortLabel: true, text: true, type: true, order: true } },
          },
          orderBy: { question: { order: "asc" } },
        },
      },
    }),
    prisma.employeeFeedbackViewer.findMany({
      select: { userId: true, createdAt: true },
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
  const roles = [...Array.from(roleSet).filter((r) => r.toLowerCase() !== "other").sort(), "Other"];

  const totalSubmissions = submissions.length;
  const overallAvg =
    totalSubmissions > 0
      ? Number(
          (
            submissions.reduce((sum, s) => sum + s.overallScore, 0) / totalSubmissions
          ).toFixed(2),
        )
      : 0;

  const questions = allQuestions.filter((q) => q.isActive);

  // Per-question rating averages
  const ratingQuestions = questions.filter((q) => q.type === "RATING");
  const questionStats = ratingQuestions.map((q) => {
    const scores: number[] = [];
    for (const s of submissions) {
      const ans = s.answers.find((a) => a.questionId === q.id);
      if (ans?.score != null) scores.push(ans.score);
    }
    const avg =
      scores.length > 0
        ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2))
        : 0;
    return {
      id: q.id,
      label: q.shortLabel || q.text,
      text: q.text,
      avg,
      count: scores.length,
    };
  });

  // Per-branch summary
  const branchMap = new Map<string, { id: string; name: string; count: number; scoreSum: number }>();
  for (const s of submissions) {
    const bId = s.branch?.id ?? "unspecified";
    const bName = s.branch?.name ?? "Unspecified";
    const entry = branchMap.get(bId) ?? { id: bId, name: bName, count: 0, scoreSum: 0 };
    entry.count += 1;
    entry.scoreSum += s.overallScore;
    branchMap.set(bId, entry);
  }
  const branchStats = [...branchMap.values()]
    .map((b) => ({
      id: b.id,
      name: b.name,
      count: b.count,
      avg: Number((b.scoreSum / b.count).toFixed(2)),
    }))
    .sort((a, b) => b.count - a.count);

  const lowestArea =
    questionStats.filter((q) => q.count > 0).sort((a, b) => a.avg - b.avg)[0] ?? null;

  const complaintsCount = submissions.filter((s) =>
    s.answers.some((a) => a.question.type === "TEXT" && a.textResponse?.trim()),
  ).length;

  return {
    questions,
    allQuestions,
    branches,
    roles,
    submissions,
    viewerUserIds: viewers.map((v) => v.userId),
    allDashboardUsers,
    stats: {
      totalSubmissions,
      overallAvg,
      lowestArea,
      branchesRepresented: branchStats.length,
      complaintsCount,
    },
    questionStats,
    branchStats,
  };
}
