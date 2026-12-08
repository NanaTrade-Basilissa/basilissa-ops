import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import { enqueue, type JobContext } from "@/lib/platform/jobs";
import { sendEmail } from "@/lib/platform/email";
import { getEnv } from "@/lib/platform/env";
import { scoped } from "@/lib/platform/logger";

const log = scoped("training.jobs");

export const TRAINING_ASSIGNMENT_EMAIL = "training.assignment_email";

/**
 * Safe Gmail SMTP pacing for bulk training rollouts:
 * - 8 emails per 15-minute cron sweep (32/hour), leaving room in the
 *   10-job sweep budget for urgent password resets, invites, and alerts.
 */
export const TRAINING_EMAIL_BATCH_SIZE = 8;
export const TRAINING_EMAIL_BATCH_INTERVAL_MS = 15 * 60 * 1000;

export type TrainingAssignmentEmailPayload = {
  courseId: string;
  courseTitle: string;
  employeeId: string;
  employeeEmail: string;
  firstName: string;
  lastName: string;
  dueDateFormatted?: string;
  category?: string;
  estimatedMinutes?: number;
};

/**
 * Sends a single training assignment email using a stable per-course/per-employee
 * idempotency key so retries never duplicate delivered messages.
 */
export async function sendSingleTrainingAssignmentEmail(
  payload: TrainingAssignmentEmailPayload,
  options?: { retrying?: boolean },
) {
  const fullName = `${payload.firstName} ${payload.lastName}`.trim();
  const appUrl = getEnv().NEXT_PUBLIC_APP_URL || "https://ops.basilissagh.com";

  const lines: string[] = [
    `Hello ${payload.firstName},`,
    "",
    "A new training course has been assigned to you by the HR & Operations team:",
    "",
    `Course: ${payload.courseTitle}`,
  ];

  if (payload.category) lines.push(`Category: ${payload.category}`);
  if (payload.estimatedMinutes) lines.push(`Estimated Duration: ~${payload.estimatedMinutes} minutes`);
  if (payload.dueDateFormatted) lines.push(`Due Date: ${payload.dueDateFormatted}`);

  lines.push(
    "",
    "Please open the Basilissa Staff Mobile App and navigate to the Training Hub to complete your lessons and quiz.",
    "",
    `Portal Link: ${appUrl}/admin/training`,
  );

  return sendEmail({
    to: [payload.employeeEmail],
    from: "Basilissa HR",
    recipientName: fullName,
    subject: `New Training Course: ${payload.courseTitle}`,
    template: "generic",
    data: {
      heading: "NEW TRAINING ASSIGNED",
      message: lines.join("\n"),
      buttonText: "Open Training Hub",
      buttonUrl: `${appUrl}/admin/training`,
      from: "Basilissa HR & Training",
    },
    idempotencyKey: `training-assign:${payload.courseId}:${payload.employeeId}`,
    ...(options?.retrying ? { skipIfAlreadySent: true } : {}),
    context: { courseId: payload.courseId, employeeId: payload.employeeId },
  });
}

/**
 * Enqueues training assignment emails into the Postgres job queue, paced in
 * batches of 8 every 15 minutes and chained after any existing pending training
 * email tail so publishing multiple courses back-to-back never collides.
 */
export async function enqueueTrainingAssignmentEmails(
  payloads: TrainingAssignmentEmailPayload[],
): Promise<number> {
  if (payloads.length === 0) return 0;

  const nowMs = Date.now();
  const lastPending = await prisma.job.findFirst({
    where: {
      type: TRAINING_ASSIGNMENT_EMAIL,
      status: "PENDING",
    },
    orderBy: { runAt: "desc" },
    select: { runAt: true },
  });

  // Start immediately if queue is idle; otherwise start one window after the current tail.
  const baseMs =
    lastPending && lastPending.runAt.getTime() > nowMs
      ? lastPending.runAt.getTime() + TRAINING_EMAIL_BATCH_INTERVAL_MS
      : nowMs;

  let queued = 0;
  for (let i = 0; i < payloads.length; i++) {
    const batchIndex = Math.floor(i / TRAINING_EMAIL_BATCH_SIZE);
    const runAt = new Date(baseMs + batchIndex * TRAINING_EMAIL_BATCH_INTERVAL_MS);
    await enqueue(
      TRAINING_ASSIGNMENT_EMAIL,
      payloads[i] as unknown as Prisma.InputJsonValue,
      { runAt, maxAttempts: 5 },
    );
    queued++;
  }

  log.info("Enqueued rate-limited training assignment emails", {
    count: queued,
    batches: Math.ceil(queued / TRAINING_EMAIL_BATCH_SIZE),
    firstRunAt: new Date(baseMs).toISOString(),
  });

  return queued;
}

/**
 * Background job handler for `training.assignment_email`.
 * Throws on retryable failures so the job queue retries with backoff.
 */
export async function handleTrainingAssignmentEmail(
  rawPayload: unknown,
  context: JobContext,
): Promise<void> {
  const payload = rawPayload as Partial<TrainingAssignmentEmailPayload> | null;
  if (!payload?.courseId || !payload?.employeeId || !payload?.employeeEmail || !payload?.courseTitle) {
    log.warn("Invalid training.assignment_email payload, skipping", { jobId: context.jobId });
    return;
  }

  const res = await sendSingleTrainingAssignmentEmail(
    {
      courseId: payload.courseId,
      courseTitle: payload.courseTitle,
      employeeId: payload.employeeId,
      employeeEmail: payload.employeeEmail,
      firstName: payload.firstName ?? "Team Member",
      lastName: payload.lastName ?? "",
      dueDateFormatted: payload.dueDateFormatted,
      category: payload.category,
      estimatedMinutes: payload.estimatedMinutes,
    },
    { retrying: context.retrying },
  );

  if (res.status === "failed" && res.retryable) {
    throw res.error instanceof Error ? res.error : new Error(String(res.error));
  }
}
