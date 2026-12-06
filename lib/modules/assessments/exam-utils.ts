import { randomInt } from "node:crypto";

export type IntegrityEventType = "APP_SWITCH" | "SCREENSHOT_DETECTED";

export type IntegrityEvent = {
  type: IntegrityEventType;
  leftAt: string;
  returnedAt?: string;
  durationMs?: number;
  questionIndex?: number;
};

/**
 * Unbiased Fisher-Yates shuffle using Node's crypto.randomInt.
 * Returns a new array without mutating the input.
 */
export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Builds the snapshotted questionOrder and optionOrders for a single attempt.
 *
 * - If `drawCount` is set (and smaller than total questions), shuffles all
 *   questions and draws `drawCount` of them.
 * - Else if `shuffleQuestions` is true, shuffles all questions.
 * - Else preserves canonical section/question order.
 * - If `shuffleOptions` is true, shuffles the option IDs for each selected question.
 */
export function buildAttemptSnapshot(
  questions: readonly { id: string; optionIds: readonly string[] }[],
  config: {
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    drawCount: number | null;
  },
): {
  questionOrder: string[];
  optionOrders: Record<string, string[]>;
} {
  const needsShuffle = config.shuffleQuestions || (config.drawCount !== null && config.drawCount > 0);
  const ordered = needsShuffle ? shuffleArray(questions) : [...questions];

  const drawn =
    config.drawCount !== null && config.drawCount > 0 && config.drawCount < ordered.length
      ? ordered.slice(0, config.drawCount)
      : ordered;

  const questionOrder = drawn.map((q) => q.id);
  const optionOrders: Record<string, string[]> = {};

  if (config.shuffleOptions) {
    for (const q of drawn) {
      optionOrders[q.id] = shuffleArray(q.optionIds);
    }
  }

  return { questionOrder, optionOrders };
}

export function parseQuestionOrder(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const ids = raw.filter((x): x is string => typeof x === "string" && x.length > 0);
  return ids.length > 0 ? ids : null;
}

export function parseOptionOrders(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      result[k] = v.filter((x): x is string => typeof x === "string");
    }
  }
  return result;
}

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

/**
 * Reorders options according to a snapshotted option order while keeping any
 * options added later (if any) at the end.
 */
export function applyOptionOrder<T extends { id: string }>(
  options: readonly T[],
  order: readonly string[] | undefined,
): T[] {
  if (!order || order.length === 0) return [...options];
  const byId = new Map(options.map((o) => [o.id, o]));
  const ordered: T[] = [];
  for (const id of order) {
    const opt = byId.get(id);
    if (opt) {
      ordered.push(opt);
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) {
    ordered.push(remaining);
  }
  return ordered;
}
