"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { Check, CheckCircle2, ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type QuestionItem = {
  id: string;
  text: string;
  shortLabel: string | null;
  type: "RATING" | "TEXT";
  isRequired: boolean;
  order: number;
};

type BranchItem = {
  id: string;
  name: string;
};

function createToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sv_${crypto.randomUUID()}`;
  }
  return `sv_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function StaffVoiceForm({
  surveyId,
  branches,
  roles,
  questions,
}: {
  surveyId: string;
  branches: BranchItem[];
  roles: string[];
  questions: QuestionItem[];
}) {
  const tokenRef = useRef<string>(createToken());
  const [branchId, setBranchId] = useState<string>("");
  const [staffRole, setStaffRole] = useState<string>("");
  const [roleOpen, setRoleOpen] = useState(false);
  const [roleQuery, setRoleQuery] = useState("");
  const roleBoxRef = useRef<HTMLDivElement>(null);
  const roleInputRef = useRef<HTMLInputElement>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredRoles = useMemo(() => {
    const tokens = roleQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return roles;
    return roles.filter((r) => {
      const lower = r.toLowerCase();
      return tokens.every((t) => lower.includes(t));
    });
  }, [roles, roleQuery]);

  useEffect(() => {
    if (!roleOpen) return;
    roleInputRef.current?.focus();
    function handleOutside(e: MouseEvent) {
      if (roleBoxRef.current && !roleBoxRef.current.contains(e.target as Node)) {
        setRoleOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setRoleOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [roleOpen]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!branchId) {
      setError("Please select your branch.");
      return;
    }
    if (!staffRole) {
      setError("Please select your role.");
      return;
    }
    for (const q of questions) {
      if (q.isRequired && q.type === "RATING" && !scores[q.id]) {
        setError(`Please select a rating (1–5) for "${q.shortLabel || q.text}".`);
        return;
      }
      if (q.isRequired && q.type === "TEXT" && !texts[q.id]?.trim()) {
        setError(`Please complete "${q.shortLabel || q.text}".`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        surveyId,
        submissionToken: tokenRef.current,
        branchId,
        staffRole,
        answers: questions.map((q) => ({
          questionId: q.id,
          score: q.type === "RATING" ? (scores[q.id] ?? null) : null,
          textResponse: q.type === "TEXT" ? (texts[q.id]?.trim() || null) : null,
        })),
      };

      const res = await fetch("/api/staff-voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error || "Could not submit your feedback. Please try again.");
        setSubmitting(false);
        return;
      }

      setSubmitted(true);
    } catch {
      setError("Network error. Please check your internet connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="rounded-lg border border-border bg-card p-8 text-center shadow-sm space-y-4">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
          <CheckCircle2 className="size-6" />
        </div>
        <h2 className="font-heading text-xl font-bold text-foreground">
          Thank you for speaking up
        </h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">
          Your anonymous feedback has been submitted securely. Your name was not recorded, and no
          one at your branch will see your answers.
        </p>
        <div className="pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              tokenRef.current = createToken();
              setBranchId("");
              setStaffRole("");
              setScores({});
              setTexts({});
              setError(null);
              setSubmitted(false);
            }}
          >
            Submit another response
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      {/* Branch & Role dropdowns */}
      <section className="rounded-lg border border-border bg-card p-5 shadow-sm grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label htmlFor="staff-voice-branch" className="block text-sm font-semibold text-foreground">
            Branch <span className="text-destructive">*</span>
          </label>
          <NativeSelect
            id="staff-voice-branch"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="h-10 text-sm"
            containerClassName="w-full"
          >
            <option value="">Select your branch...</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </NativeSelect>
        </div>

        <div className="space-y-2" ref={roleBoxRef}>
          <label htmlFor="staff-voice-role" className="block text-sm font-semibold text-foreground">
            Role <span className="text-destructive">*</span>
          </label>
          <div className="relative">
            <button
              id="staff-voice-role"
              type="button"
              aria-expanded={roleOpen}
              aria-haspopup="listbox"
              onClick={() => setRoleOpen((o) => !o)}
              className={cn(
                "flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-sm transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                !staffRole && "text-muted-foreground",
              )}
            >
              <span className="truncate">{staffRole || "Select your role..."}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground ml-2" />
            </button>

            {roleOpen && (
              <div className="absolute left-0 right-0 top-full z-50 mt-1.5 rounded-lg border border-border bg-popover shadow-lg overflow-hidden">
                <div className="relative border-b border-border p-2">
                  <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    ref={roleInputRef}
                    value={roleQuery}
                    onChange={(e) => setRoleQuery(e.target.value)}
                    placeholder="Search role..."
                    className="h-8 pl-7 text-xs"
                  />
                </div>
                <div role="listbox" className="max-h-56 overflow-y-auto py-1">
                  {filteredRoles.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                      No matching roles found.
                    </p>
                  ) : (
                    filteredRoles.map((role) => {
                      const selected = staffRole === role;
                      return (
                        <button
                          key={role}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            setStaffRole(role);
                            setRoleOpen(false);
                            setRoleQuery("");
                          }}
                          className={cn(
                            "flex w-full items-center justify-between px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60",
                            selected && "bg-primary/10 font-semibold text-foreground",
                          )}
                        >
                          <span className="truncate">{role}</span>
                          {selected && <Check className="size-4 shrink-0 text-primary" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Questions */}
      {questions.map((q) => {
        const selectedScore = scores[q.id];
        return (
          <section
            key={q.id}
            className="rounded-lg border border-border bg-card p-5 shadow-sm space-y-5"
          >
            <p className="text-sm font-semibold text-foreground leading-snug">
              {q.text}
              {q.isRequired && <span className="text-destructive ml-1">*</span>}
            </p>

            {q.type === "RATING" ? (
              <div className="space-y-3">
                {/* Linear radio scale matching Google Forms style */}
                <div className="grid grid-cols-[auto_repeat(5,minmax(0,1fr))_auto] items-center gap-x-2 sm:gap-x-4 gap-y-3 py-1">
                  {/* Top row: empty left spacer + 1..5 + empty right spacer */}
                  <span />
                  {[1, 2, 3, 4, 5].map((num) => (
                    <span
                      key={`lbl-${num}`}
                      className="text-center text-xs font-medium text-foreground tabular-nums"
                    >
                      {num}
                    </span>
                  ))}
                  <span />

                  {/* Bottom row: Very poor + 5 radio circles + Excellent */}
                  <span className="text-xs text-muted-foreground pr-1 sm:pr-2 whitespace-nowrap">
                    Very poor
                  </span>
                  {[1, 2, 3, 4, 5].map((num) => {
                    const selected = selectedScore === num;
                    return (
                      <div key={`opt-${num}`} className="flex justify-center">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-label={`${q.shortLabel || q.text}: ${num} out of 5`}
                          onClick={() => setScores((prev) => ({ ...prev, [q.id]: num }))}
                          className={cn(
                            "flex size-6 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                            selected
                              ? "border-primary"
                              : "border-muted-foreground/50 hover:border-foreground/70",
                          )}
                        >
                          {selected && (
                            <span className="size-3 rounded-full bg-primary" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                  <span className="text-xs text-muted-foreground pl-1 sm:pl-2 whitespace-nowrap">
                    Excellent
                  </span>
                </div>

                {selectedScore != null && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setScores((prev) => {
                          const next = { ...prev };
                          delete next[q.id];
                          return next;
                        })
                      }
                      className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                    >
                      Clear selection
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Textarea
                value={texts[q.id] ?? ""}
                onChange={(e) => setTexts((prev) => ({ ...prev, [q.id]: e.target.value }))}
                placeholder="Write your honest thoughts here (optional)..."
                rows={4}
                maxLength={4000}
                className="resize-y text-sm"
              />
            )}
          </section>
        );
      })}

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs font-medium text-destructive">
          {error}
        </div>
      )}

      <div className="pt-1 pb-8">
        <Button type="submit" size="lg" className="w-full font-semibold" disabled={submitting}>
          {submitting ? "Submitting anonymously..." : "Submit Anonymous Feedback"}
        </Button>
      </div>
    </form>
  );
}
