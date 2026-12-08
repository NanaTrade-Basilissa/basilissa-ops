/**
 * Client-safe identity constants. Kept out of `session.ts` so `proxy.ts` can
 * read the cookie name without pulling the JWT library into the proxy bundle.
 */

import { JobStatus, Role } from "@prisma/client";

export const SESSION_COOKIE_NAME = "basilissa_admin_session";
export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days sliding window
export const SESSION_REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000; // Refresh window: renew if < 6 days remaining (active within last day)

/**
 * Holds a half-finished sign-in between the password step and the second
 * factor. Deliberately a different cookie: a pending token must never be
 * mistakable for a session, and clearing one must not clear the other.
 */
export const MFA_PENDING_COOKIE_NAME = "basilissa_mfa_pending";

/**
 * Cookie for remembering a trusted device across sign-ins, bypassing the
 * second-factor challenge for 30 days unless revoked or sessionVersion is bumped.
 */
export const TRUSTED_DEVICE_COOKIE_NAME = "basilissa_trusted_device";
export const TRUSTED_DEVICE_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Multi-factor authentication for roles that can do real damage.
 *
 * Required, not offered, for the roles below. A Super Admin can grant
 * themselves any role and HR controls the rules deciding what people are paid;
 * a single reused password should not be all that stands in front of either.
 *
 * Lives here rather than in `mfa.ts` so the enforcement wiring can be checked
 * without importing the server-only service that acts on it. Every role listed
 * must hold `admin:access`, or it is told to enrol on a page it cannot reach —
 * `tests/mfa-enforcement.test.ts` asserts that.
 */
export const MFA_REQUIRED_ROLES: readonly Role[] = [
  Role.SUPER_ADMIN,
];

export const MFA_RECOMMENDED_ROLES: readonly Role[] = [
  Role.ADMINISTRATOR,
  Role.HR,
];

/**
 * How long a password reset link lasts.
 *
 * An hour: long enough to walk to a computer, short enough that a link left in
 * an inbox, a forwarded thread or a screenshot stops working before anyone
 * thinks to use it.
 *
 * Here rather than beside the reset service so the worker's housekeeping can
 * read it without importing anything request-scoped.
 */
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export const EMAIL_JOB_TYPES = [
  "feedback.notify",
  "identity.password_reset_send",
  "assessments.invitation_send",
  "assessments.notify_hr",
  "aptitude.invitation_send",
  "aptitude.notify_hr",
  "aptitude.candidate_result_send",
  "training.assignment_email",
] as const;

export type EmailJobType = (typeof EMAIL_JOB_TYPES)[number];

export type FormattedEmailJob = {
  id: string;
  type: string;
  typeLabel: string;
  recipient: string;
  subject: string;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  lastError: string | null;
  createdAt: Date;
  completedAt: Date | null;
  payload: Record<string, unknown>;
};

export type JobCategory = "email" | "system" | "maintenance" | "sync" | "other";

export type FormattedJob = {
  id: string;
  type: string;
  typeLabel: string;
  category: JobCategory;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  lastError: string | null;
  lockedAt: Date | null;
  lockedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  payload: Record<string, unknown>;
};

export type JobQueueStats = {
  total: number;
  pending: number;
  running: number;
  succeeded: number;
  dead: number;
};


export type AuditLogFilters = {
  search?: string;
  action?: string;
  entityType?: string;
  actorEmail?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
};

export type AuditLogItem = {
  id: string;
  occurredAt: Date;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  metadata: unknown;
};

export type AuditLogSearchResult = {
  items: AuditLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Distinct human actor emails present in the audit log, sorted alphabetically. */
  actorOptions: string[];
};

export type FormattedCustomRole = {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissionCount: number;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
  createdBy: { id: string; name: string; email: string } | null;
};

export type RoleFormState =
  | {
      success?: boolean;
      error?: string;
      fieldErrors?: Record<string, string>;
      roleId?: string;
    }
  | undefined;


export * from "./audit-format";
