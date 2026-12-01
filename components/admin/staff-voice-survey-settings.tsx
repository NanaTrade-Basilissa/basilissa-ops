"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function StaffVoiceSurveySettings({
  surveyId,
  initialTitle,
  initialDescription,
  initialStatus,
  editable,
}: {
  surveyId: string;
  initialTitle: string;
  initialDescription: string | null;
  initialStatus: "DRAFT" | "PUBLISHED" | "CLOSED";
  editable: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription ?? "");
  const [status, setStatus] = useState<"DRAFT" | "PUBLISHED" | "CLOSED">(initialStatus);
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Title cannot be empty.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/staff-voice/surveys/${surveyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || null,
          status,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        toast.error(data?.error || "Could not save survey settings.");
        return;
      }
      toast.success("Survey settings updated.");
      router.refresh();
    } catch {
      toast.error("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">Survey Details &amp; Status</CardTitle>
        <CardDescription className="text-xs">
          Edit the title, intro message, or status anytime — even while Published.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-4 max-w-2xl">
          <div className="space-y-1.5">
            <Label htmlFor="sv-settings-title" className="text-xs">
              Survey title
            </Label>
            <Input
              id="sv-settings-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={!editable}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sv-settings-desc" className="text-xs">
              Intro message
            </Label>
            <Textarea
              id="sv-settings-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              disabled={!editable}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sv-settings-status" className="text-xs">
              Status
            </Label>
            <NativeSelect
              id="sv-settings-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as "DRAFT" | "PUBLISHED" | "CLOSED")}
              disabled={!editable}
              className="h-9 text-xs"
              containerClassName="w-full sm:w-56"
            >
              <option value="DRAFT">Draft (not accepting responses)</option>
              <option value="PUBLISHED">Published (accepting anonymous responses)</option>
              <option value="CLOSED">Closed (archived, read-only)</option>
            </NativeSelect>
          </div>

          {editable && (
            <div className="pt-1">
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
                Save Settings
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
