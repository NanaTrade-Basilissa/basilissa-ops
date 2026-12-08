import "server-only";

import { prisma } from "@/lib/platform/prisma";
import { scoped } from "@/lib/platform/logger";
import { createInboxNotifications } from "@/lib/platform/inbox";
import { sendEmployeePushNotification } from "@/lib/platform/push";
import {
  enqueueTrainingAssignmentEmails,
  sendSingleTrainingAssignmentEmail,
  type TrainingAssignmentEmailPayload,
} from "./jobs";

const log = scoped("training:notifications");

export type TrainingAssignmentNoticeInput = {
  courseId: string;
  courseTitle: string;
  employeeIds: string[];
  dueAt?: Date | null;
  category?: string;
  estimatedMinutes?: number;
};

/**
 * Dispatches multi-channel notifications when training is assigned:
 * 1. In-App Notification (inbox row)
 * 2. Mobile Push Notification (FCM / Expo)
 * 3. Email Notification (if the employee has an email on file)
 *
 * SMS is intentionally omitted.
 */
export async function notifyTrainingAssignment({
  courseId,
  courseTitle,
  employeeIds,
  dueAt,
  category,
  estimatedMinutes,
}: TrainingAssignmentNoticeInput): Promise<{
  inboxCount: number;
  pushCount: number;
  emailCount: number;
}> {
  if (employeeIds.length === 0) {
    return { inboxCount: 0, pushCount: 0, emailCount: 0 };
  }

  // 1. Fetch employee details
  const employees = await prisma.employee.findMany({
    where: { id: { in: employeeIds } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
    },
  });

  if (employees.length === 0) {
    return { inboxCount: 0, pushCount: 0, emailCount: 0 };
  }

  const dueDateFormatted = dueAt
    ? dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : undefined;

  // 2. In-App Notification (Inbox)
  let inboxCount = 0;
  try {
    inboxCount = await createInboxNotifications(
      employees.map((emp) => ({
        employeeId: emp.id,
        kind: "TRAINING_ASSIGNED",
        title: `New Training: ${courseTitle}`,
        body: `You have been assigned "${courseTitle}".${
          dueDateFormatted ? ` Due by ${dueDateFormatted}.` : ""
        } Please complete this module in your Training Hub.`,
        data: {
          courseId,
          type: "training_assignment",
        },
      }))
    );
    log.info("Created in-app training notifications", { courseId, count: inboxCount });
  } catch (err) {
    log.error("Failed to create in-app notifications for training assignment", { courseId, error: err });
  }

  // 3. Mobile Push Notifications
  let pushCount = 0;
  for (const emp of employees) {
    try {
      const res = await sendEmployeePushNotification(emp.id, {
        title: "New Training Assigned 🎓",
        body: `"${courseTitle}" has been assigned to you.${
          dueDateFormatted ? ` Due by ${dueDateFormatted}.` : ""
        } Tap to open.`,
        data: {
          courseId,
          kind: "TRAINING_ASSIGNED",
        },
        priority: "high",
      });
      pushCount += res.dispatched;
    } catch (err) {
      log.warn("Push notification failed for employee", { employeeId: emp.id, error: err });
    }
  }

  // 4. Email Notifications (immediate for small manual batches <= 5; rate-limited
  // background queue at 8 per 15 min for larger rollouts so Gmail SMTP never throttles)
  let emailCount = 0;
  const emailPayloads: TrainingAssignmentEmailPayload[] = employees
    .filter((e) => Boolean(e.email?.trim()))
    .map((emp) => ({
      courseId,
      courseTitle,
      employeeId: emp.id,
      employeeEmail: emp.email!.trim(),
      firstName: emp.firstName,
      lastName: emp.lastName,
      dueDateFormatted,
      category,
      estimatedMinutes,
    }));

  if (emailPayloads.length > 0 && emailPayloads.length <= 5) {
    for (const payload of emailPayloads) {
      try {
        const sendResult = await sendSingleTrainingAssignmentEmail(payload);
        if (sendResult.status === "sent") {
          emailCount++;
        }
      } catch (err) {
        log.warn("Failed to send training email to employee", {
          employeeId: payload.employeeId,
          error: err,
        });
      }
    }
  } else if (emailPayloads.length > 5) {
    try {
      emailCount = await enqueueTrainingAssignmentEmails(emailPayloads);
    } catch (err) {
      log.error("Failed to enqueue training assignment emails", { courseId, error: err });
    }
  }

  log.info("Dispatched training assignment notices", {
    courseId,
    totalEmployees: employees.length,
    inboxCount,
    pushCount,
    emailCount,
    emailMode: emailPayloads.length > 5 ? "queued_rate_limited" : "immediate",
  });

  return { inboxCount, pushCount, emailCount };
}
