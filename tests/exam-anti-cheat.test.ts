import { describe, expect, it } from "vitest";
import {
  applyOptionOrder,
  buildAttemptSnapshot,
  parseIntegrityEvents,
  parseOptionOrders,
  parseQuestionOrder,
} from "@/lib/modules/assessments/exam-utils";

describe("Assessment Exam & Anti-Cheat Utilities", () => {
  const bank = Array.from({ length: 40 }, (_, i) => ({
    id: `q${i + 1}`,
    optionIds: [`q${i + 1}_a`, `q${i + 1}_b`, `q${i + 1}_c`, `q${i + 1}_d`],
  }));

  it("draws the exact requested subset from a larger question bank without duplicates", () => {
    const snap = buildAttemptSnapshot(bank, {
      shuffleQuestions: true,
      shuffleOptions: true,
      drawCount: 25,
    });

    expect(snap.questionOrder).toHaveLength(25);
    expect(new Set(snap.questionOrder).size).toBe(25);
    expect(Object.keys(snap.optionOrders)).toHaveLength(25);

    for (const qId of snap.questionOrder) {
      const original = bank.find((q) => q.id === qId)!;
      expect([...snap.optionOrders[qId]].sort()).toEqual([...original.optionIds].sort());
    }
  });

  it("preserves canonical order when shuffle and drawCount are disabled", () => {
    const snap = buildAttemptSnapshot(bank.slice(0, 5), {
      shuffleQuestions: false,
      shuffleOptions: false,
      drawCount: null,
    });

    expect(snap.questionOrder).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    expect(snap.optionOrders).toEqual({});
  });

  it("handles drawCount larger than bank by returning all questions", () => {
    const snap = buildAttemptSnapshot(bank.slice(0, 10), {
      shuffleQuestions: false,
      shuffleOptions: false,
      drawCount: 25,
    });

    expect(snap.questionOrder).toHaveLength(10);
    expect(new Set(snap.questionOrder).size).toBe(10);
  });

  it("applies snapshotted option order cleanly", () => {
    const options = [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
      { id: "c", text: "C" },
    ];
    const reordered = applyOptionOrder(options, ["c", "a", "b"]);
    expect(reordered.map((o) => o.id)).toEqual(["c", "a", "b"]);
  });

  it("parses questionOrder, optionOrders, and integrityEvents safely", () => {
    expect(parseQuestionOrder(["q1", "q2"])).toEqual(["q1", "q2"]);
    expect(parseQuestionOrder(null)).toBeNull();
    expect(parseOptionOrders({ q1: ["a", "b"] })).toEqual({ q1: ["a", "b"] });

    const events = parseIntegrityEvents([
      { type: "APP_SWITCH", leftAt: "2026-12-06T09:00:00Z", durationMs: 4200, questionIndex: 3 },
      { invalid: true },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("APP_SWITCH");
    expect(events[0].questionIndex).toBe(3);
  });
});
