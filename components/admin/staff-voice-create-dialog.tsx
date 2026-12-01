"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

export function StaffVoiceCreateDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState(
    "At Basilissa, our people come first. We want to hear honestly how things are going for you. This form is anonymous. Your name is not required, and no one at your branch will see your answers.",
  );
  const [publishImmediately, setPublishImmediately] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Please enter a survey title.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/staff-voice/surveys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || null,
          publishImmediately,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not create survey.");
        return;
      }
      toast.success("Survey created.");
      setOpen(false);
      setTitle("");
      router.push(`/admin/staff-voice/${data.survey.id}`);
      router.refresh();
    } catch {
      toast.error("Network error while creating survey.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button type="button" size="sm" className="h-9 gap-1.5 text-xs">
            <Plus className="size-4" />
            <span className="hidden sm:inline">New survey</span>
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create Employee Feedback Survey</DialogTitle>
          <DialogDescription>
            Create an anonymous feedback survey, add your questions, and configure who can view
            responses. You can edit questions even after publishing.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="sv-create-title" className="text-xs">
              Survey title
            </Label>
            <Input
              id="sv-create-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q1 2027 Staff Pulse"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sv-create-desc" className="text-xs">
              Intro message shown to staff
            </Label>
            <Textarea
              id="sv-create-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/20 px-3 py-2.5">
            <div>
              <p className="text-xs font-medium text-foreground">Publish immediately</p>
              <p className="text-[11px] text-muted-foreground">
                Leave off to start as Draft while adding questions.
              </p>
            </div>
            <Switch
              checked={publishImmediately}
              onChange={(e) => setPublishImmediately(e.target.checked)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              Create Survey
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
