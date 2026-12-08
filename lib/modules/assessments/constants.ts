import { AssessmentQuestionKind, AssessmentStatus } from "@prisma/client";

/** Client-safe labels and limits. No server-only imports. */

export const QUESTION_KIND_LABEL: Record<AssessmentQuestionKind, string> = {
  SINGLE_CHOICE: "One correct answer",
  MULTI_CHOICE: "Several correct answers",
  FREE_TEXT: "Written answer (not scored)",
};

export const STATUS_LABEL: Record<AssessmentStatus, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  CLOSED: "Closed",
};

/** Bounds that stop a form producing something unusable. */
export const MAX_OPTIONS_PER_QUESTION = 8;
export const MIN_OPTIONS_PER_QUESTION = 2;
export const MAX_FREE_TEXT_LENGTH = 4000;

/**
 * A week. Long enough to cover a rota and a weekend, short enough that a link
 * found in an inbox months later does not still work.
 */
export const DEFAULT_INVITATION_TTL_HOURS = 168;

export type IntegrityEventType = "APP_SWITCH" | "SCREENSHOT_DETECTED";

export type IntegrityEvent = {
  type: IntegrityEventType;
  leftAt: string;
  returnedAt?: string;
  durationMs?: number;
  questionIndex?: number;
};

export type ExamConfig = {
  secondsPerQuestion: number | null;
  oneQuestionAtATime: boolean;
  enforceAppSwitchLimit: boolean;
  blockCopySelect: boolean;
  currentQuestionIndex: number;
  currentQuestionStartedAt: string | null;
  appSwitchCount: number;
  totalQuestions: number;
};

export function parseIntegrityEvents(raw: unknown): IntegrityEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is IntegrityEvent =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as IntegrityEvent).type === "string" &&
      typeof (item as IntegrityEvent).leftAt === "string",
  );
}
