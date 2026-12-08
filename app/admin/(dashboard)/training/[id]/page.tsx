import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ChevronLeft,
  GraduationCap,
  FileText,
  Users,
  Clock,
  Send,
  Trash2,
  Calendar,
  CheckCircle2,
  AlertCircle,
  FileCheck,
} from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { requirePermission } from "@/lib/modules/identity/server";
import { getTrainingCourse, getCourseAssignments } from "@/lib/modules/training/queries";
import { Badge } from "@/components/ui/badge";
import { PageTabs } from "@/components/admin/page-shell";
import { CourseAddMaterialMenu } from "@/components/admin/training/course-add-material-menu";
import { CourseMaterialsList } from "@/components/admin/training/course-materials-list";
import { CourseAssignmentsTable } from "@/components/admin/training/course-assignments-table";
import { CourseEditDialog } from "@/components/admin/training/course-edit-dialog";
import { CourseHeaderActions } from "@/components/admin/training/course-header-actions";

export const metadata: Metadata = {
  title: "Course Details | Training Hub",
};

export const dynamic = "force-dynamic";

export default async function CourseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  await requirePermission("training:read");
  const { id } = await params;
  const { tab } = await searchParams;
  const activeTab = tab === "assignments" ? "assignments" : "materials";

  const [course, assignments, rawEmployees, assessments] = await Promise.all([
    getTrainingCourse(id),
    getCourseAssignments(id),
    prisma.employee.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        jobTitle: true,
        branchAssignments: {
          where: { isPrimary: true },
          select: { branch: { select: { name: true } } },
        },
      },
      orderBy: { firstName: "asc" },
    }),
    prisma.assessment.findMany({
      where: { deletedAt: null },
      select: { id: true, title: true, status: true },
      orderBy: { title: "asc" },
    }),
  ]);

  if (!course) {
    notFound();
  }

  const availableEmployees = rawEmployees.map((e) => ({
    id: e.id,
    name: `${e.firstName} ${e.lastName}`,
    code: e.employeeCode,
    jobTitle: e.jobTitle,
    branchName: e.branchAssignments[0]?.branch?.name ?? "Unassigned",
  }));

  const statusMap = {
    PUBLISHED: { label: "Active", className: "bg-emerald-600 text-white" },
    DRAFT: { label: "Draft", className: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" },
    ARCHIVED: { label: "Archived", className: "bg-muted text-muted-foreground" },
  };

  const statusInfo = statusMap[course.status] ?? statusMap.DRAFT;

  return (
    <div className="space-y-6 min-w-0 max-w-full pb-12">
      {/* Top Breadcrumb & Navigation */}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link
          href="/admin/training"
          className="flex items-center gap-1 hover:text-foreground transition-colors"
        >
          <ChevronLeft className="size-3.5" />
          Back to Training Hub
        </Link>
        <span>/</span>
        <span className="truncate max-w-xs font-medium text-foreground">
          {course.title}
        </span>
      </div>

      {/* Course Header Banner */}
      <div className="rounded-2xl border border-border bg-card p-6 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusInfo.className}`}>
                {statusInfo.label}
              </span>
              <Badge variant="outline" className="text-xs">
                {course.category}
              </Badge>
              {course.isMandatory && (
                <Badge variant="destructive" className="text-[10px] uppercase tracking-wide">
                  Mandatory
                </Badge>
              )}
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {course.title}
            </h1>

            {course.description && (
              <p className="max-w-3xl text-xs text-muted-foreground leading-relaxed">
                {course.description}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground pt-1">
              <div className="flex items-center gap-1.5">
                <Clock className="size-3.5" />
                <span>Est. {course.estimatedMinutes} mins</span>
              </div>
              <div className="flex items-center gap-1.5">
                <FileText className="size-3.5" />
                <span>{course.materials.length} lesson material{course.materials.length === 1 ? "" : "s"}</span>
              </div>
              {course.dueDays && (
                <div className="flex items-center gap-1.5">
                  <Calendar className="size-3.5" />
                  <span>Due in {course.dueDays} days</span>
                </div>
              )}
              {course.quizAssessment && (
                <div className="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                  <GraduationCap className="size-3.5" />
                  <span>Attached Quiz: {course.quizAssessment.title} (Pass: {course.passScorePercent ?? 80}%)</span>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <CourseEditDialog course={course} assessments={assessments} />
            <CourseHeaderActions
              courseId={course.id}
              courseTitle={course.title}
              status={course.status}
              materialsCount={course.materials.length}
            />
          </div>
        </div>

        {/* Quick Assignment Statistics Bar */}
        <div className="mt-6 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 sm:grid-cols-4 sm:gap-4">
          <div>
            <span className="text-[11px] text-muted-foreground">Assigned Staff</span>
            <p className="text-xl font-bold">{course.assignmentsSummary.total}</p>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground">Completed</span>
            <p className="text-xl font-bold text-emerald-600">
              {course.assignmentsSummary.completed}
            </p>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground">In Progress</span>
            <p className="text-xl font-bold text-blue-600">
              {course.assignmentsSummary.inProgress}
            </p>
          </div>
          <div>
            <span className="text-[11px] text-muted-foreground">Overdue</span>
            <p className="text-xl font-bold text-amber-600">
              {course.assignmentsSummary.overdue}
            </p>
          </div>
        </div>
      </div>

      {/* Main Tabs — matches Shifts & Rota PageTabs underline style */}
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
          <PageTabs
            ariaLabel="Training course views"
            items={[
              {
                href: `/admin/training/${course.id}?tab=materials`,
                label: `Course Materials (${course.materials.length})`,
                active: activeTab === "materials",
              },
              {
                href: `/admin/training/${course.id}?tab=assignments`,
                label: `Assigned Staff & Compliance (${assignments.length})`,
                active: activeTab === "assignments",
              },
            ]}
          />
          {activeTab === "materials" && (
            <div className="pb-2">
              <CourseAddMaterialMenu courseId={course.id} assessments={assessments} />
            </div>
          )}
        </div>

        {activeTab === "materials" ? (
          <div className="space-y-3">
            {course.materials.length > 1 && (
              <div className="flex justify-end">
                <span className="text-xs text-muted-foreground">
                  Drag items to arrange delivery order on mobile app
                </span>
              </div>
            )}
            <CourseMaterialsList courseId={course.id} materials={course.materials} />
          </div>
        ) : (
          <div className="space-y-4">
            <CourseAssignmentsTable
              courseId={course.id}
              assignments={assignments}
              totalMaterials={course.materials.length}
              maxQuizAttempts={course.maxQuizAttempts}
              availableEmployees={availableEmployees}
            />
          </div>
        )}
      </div>
    </div>
  );
}
