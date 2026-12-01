"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Circle,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StaffVoiceQuestionRow = {
  id: string;
  text: string;
  shortLabel: string | null;
  type: "RATING" | "TEXT";
  order: number;
  isRequired: boolean;
  isActive: boolean;
};

export function StaffVoiceQuestionsBuilder({
  surveyId,
  questions,
  editable,
}: {
  surveyId: string;
  questions: StaffVoiceQuestionRow[];
  editable: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add form state
  const [newText, setNewText] = useState("");
  const [newShortLabel, setNewShortLabel] = useState("");
  const [newType, setNewType] = useState<"RATING" | "TEXT">("RATING");
  const [newRequired, setNewRequired] = useState(true);

  // Edit form state
  const [editText, setEditText] = useState("");
  const [editShortLabel, setEditShortLabel] = useState("");
  const [editType, setEditType] = useState<"RATING" | "TEXT">("RATING");
  const [editRequired, setEditRequired] = useState(true);

  function startEdit(q: StaffVoiceQuestionRow) {
    setAdding(false);
    setEditingId(q.id);
    setEditText(q.text);
    setEditShortLabel(q.shortLabel ?? "");
    setEditType(q.type);
    setEditRequired(q.isRequired);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newText.trim()) {
      toast.error("Please enter a question prompt.");
      return;
    }
    setBusyId("new");
    try {
      const res = await fetch("/api/admin/staff-voice/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surveyId,
          text: newText.trim(),
          shortLabel: newShortLabel.trim() || null,
          type: newType,
          isRequired: newRequired,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not add question.");
        return;
      }
      toast.success("Question added.");
      setNewText("");
      setNewShortLabel("");
      setNewType("RATING");
      setNewRequired(true);
      setAdding(false);
      router.refresh();
    } catch {
      toast.error("Network error while adding question.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(id: string) {
    if (!editText.trim()) {
      toast.error("Question prompt cannot be empty.");
      return;
    }
    setBusyId(id);
    try {
      const res = await fetch("/api/admin/staff-voice/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          text: editText.trim(),
          shortLabel: editShortLabel.trim() || null,
          type: editType,
          isRequired: editRequired,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not update question.");
        return;
      }
      toast.success("Question updated.");
      setEditingId(null);
      router.refresh();
    } catch {
      toast.error("Network error while updating question.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleActive(q: StaffVoiceQuestionRow) {
    setBusyId(q.id);
    try {
      const res = await fetch("/api/admin/staff-voice/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: q.id, isActive: !q.isActive }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not update question visibility.");
        return;
      }
      toast.success(q.isActive ? "Question hidden from form." : "Question restored to form.");
      router.refresh();
    } catch {
      toast.error("Network error.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleMove(id: string, move: "up" | "down") {
    setBusyId(id);
    try {
      const res = await fetch("/api/admin/staff-voice/questions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, move }),
      });
      if (!res.ok) {
        toast.error("Could not reorder question.");
        return;
      }
      router.refresh();
    } catch {
      toast.error("Network error.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(q: StaffVoiceQuestionRow) {
    setBusyId(q.id);
    try {
      const res = await fetch(`/api/admin/staff-voice/questions?id=${encodeURIComponent(q.id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not remove question.");
        return;
      }
      toast.success(
        data.archived
          ? "Question has existing responses — hidden from the form to preserve history."
          : "Question deleted.",
      );
      router.refresh();
    } catch {
      toast.error("Network error.");
    } finally {
      setBusyId(null);
    }
  }

  const activeCount = questions.filter((q) => q.isActive).length;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      {/* Section Header matching AssessmentBuilder */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border bg-muted/40 px-5 py-3.5">
        <div>
          <h3 className="font-heading text-sm font-semibold text-foreground">
            Survey Questions · {activeCount} active
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Changes immediately update the live anonymous form at <span className="font-mono">/staff-voice</span>.
          </p>
        </div>
        {editable && !adding && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingId(null);
              setAdding(true);
            }}
          >
            <Plus className="size-4" />
            Add question
          </Button>
        )}
      </div>

      <div className="space-y-3 p-4">
        {/* Inline New Question Card */}
        {adding && (
          <form
            onSubmit={handleCreate}
            className="rounded-lg border border-primary/40 bg-muted/20 p-4 space-y-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">New Question</p>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setAdding(false)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sv-new-text" className="text-xs">
                Question prompt
              </Label>
              <Textarea
                id="sv-new-text"
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                placeholder="e.g. Communication: How clearly does leadership share updates with your branch?"
                rows={2}
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="sv-new-label" className="text-xs">
                  Short topic label
                </Label>
                <Input
                  id="sv-new-label"
                  value={newShortLabel}
                  onChange={(e) => setNewShortLabel(e.target.value)}
                  placeholder="e.g. Communication"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sv-new-type" className="text-xs">
                  Answer type
                </Label>
                <NativeSelect
                  id="sv-new-type"
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as "RATING" | "TEXT")}
                  className="h-9 text-xs"
                  containerClassName="w-full"
                >
                  <option value="RATING">Rating scale (1–5)</option>
                  <option value="TEXT">Written answer (Long text)</option>
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between rounded-md border border-border bg-background px-3 h-9">
                <Label htmlFor="sv-new-req" className="text-xs cursor-pointer">
                  Required
                </Label>
                <Switch
                  id="sv-new-req"
                  checked={newRequired}
                  onChange={(e) => setNewRequired(e.target.checked)}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busyId === "new"}>
                {busyId === "new" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Save className="size-3.5" />
                )}
                Add question
              </Button>
            </div>
          </form>
        )}

        {/* Existing Question Cards */}
        {questions.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No questions configured yet. Click &ldquo;Add question&rdquo; to create your first one.
          </p>
        ) : (
          questions.map((q, index) => {
            const isEditing = editingId === q.id;
            const isBusy = busyId === q.id;
            const KindIcon = q.type === "RATING" ? Circle : AlignLeft;

            if (isEditing) {
              return (
                <div
                  key={q.id}
                  className="rounded-lg border border-primary/40 bg-muted/20 p-4 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-foreground">
                      Edit Question {index + 1}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setEditingId(null)}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`sv-edit-text-${q.id}`} className="text-xs">
                      Question prompt
                    </Label>
                    <Textarea
                      id={`sv-edit-text-${q.id}`}
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      rows={2}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div className="space-y-1.5">
                      <Label htmlFor={`sv-edit-label-${q.id}`} className="text-xs">
                        Short topic label
                      </Label>
                      <Input
                        id={`sv-edit-label-${q.id}`}
                        value={editShortLabel}
                        onChange={(e) => setEditShortLabel(e.target.value)}
                        placeholder="e.g. Pay"
                        className="h-9 text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`sv-edit-type-${q.id}`} className="text-xs">
                        Answer type
                      </Label>
                      <NativeSelect
                        id={`sv-edit-type-${q.id}`}
                        value={editType}
                        onChange={(e) => setEditType(e.target.value as "RATING" | "TEXT")}
                        className="h-9 text-xs"
                        containerClassName="w-full"
                      >
                        <option value="RATING">Rating scale (1–5)</option>
                        <option value="TEXT">Written answer (Long text)</option>
                      </NativeSelect>
                    </div>

                    <div className="flex items-center justify-between rounded-md border border-border bg-background px-3 h-9">
                      <Label htmlFor={`sv-edit-req-${q.id}`} className="text-xs cursor-pointer">
                        Required
                      </Label>
                      <Switch
                        id={`sv-edit-req-${q.id}`}
                        checked={editRequired}
                        onChange={(e) => setEditRequired(e.target.checked)}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleSaveEdit(q.id)}
                    >
                      {isBusy ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Save className="size-3.5" />
                      )}
                      Save changes
                    </Button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={q.id}
                className={cn(
                  "flex flex-col sm:flex-row sm:items-start justify-between gap-3 rounded-lg border border-border bg-background p-4 transition-colors",
                  !q.isActive && "opacity-60 bg-muted/30",
                )}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold tabular-nums text-muted-foreground">
                      Q{index + 1}
                    </span>
                    {q.shortLabel && (
                      <Badge variant="secondary" className="text-[11px] font-medium">
                        {q.shortLabel}
                      </Badge>
                    )}
                    <Badge variant="outline" className="gap-1 text-[11px] font-normal">
                      <KindIcon className="size-3" />
                      {q.type === "RATING" ? "Rating (1–5)" : "Written answer"}
                    </Badge>
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {q.isRequired ? "Required" : "Optional"}
                    </Badge>
                    {!q.isActive && (
                      <Badge variant="outline" className="text-[11px] text-muted-foreground">
                        Hidden
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm font-medium text-foreground leading-snug">{q.text}</p>
                </div>

                {editable && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Move up"
                      disabled={isBusy || index === 0}
                      onClick={() => handleMove(q.id, "up")}
                    >
                      <ArrowUp className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Move down"
                      disabled={isBusy || index === questions.length - 1}
                      onClick={() => handleMove(q.id, "down")}
                    >
                      <ArrowDown className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Edit question"
                      disabled={isBusy}
                      onClick={() => startEdit(q)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title={q.isActive ? "Hide from form" : "Show on form"}
                      disabled={isBusy}
                      onClick={() => handleToggleActive(q)}
                    >
                      {q.isActive ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title="Delete or archive question"
                      className="text-destructive hover:text-destructive"
                      disabled={isBusy}
                      onClick={() => handleDelete(q)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
