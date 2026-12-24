"use client";

import { useState, useTransition } from "react";
import { Loader2, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  createFeatureFlagAction,
  deleteFeatureFlagAction,
  toggleFeatureFlagAction,
} from "@/lib/modules/feature-flags/actions";

export interface FeatureFlagRow {
  id: string;
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: string;
  isSystem: boolean;
}

export function FeatureFlagsTable({ initialFlags }: { initialFlags: FeatureFlagRow[] }) {
  const [flags, setFlags] = useState<FeatureFlagRow[]>(initialFlags);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [isCreating, startCreate] = useTransition();

  const [newName, setNewName] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newEnabled, setNewEnabled] = useState(false);

  const handleToggle = async (row: FeatureFlagRow, nextEnabled: boolean) => {
    setPendingId(row.id);
    // Optimistic update
    setFlags((prev) =>
      prev.map((f) => (f.id === row.id ? { ...f, enabled: nextEnabled } : f)),
    );

    const res = await toggleFeatureFlagAction({ id: row.id, enabled: nextEnabled });
    setPendingId(null);

    if (!res.ok) {
      // Revert on error
      setFlags((prev) =>
        prev.map((f) => (f.id === row.id ? { ...f, enabled: row.enabled } : f)),
      );
      toast.error(res.error || "Failed to update flag.");
      return;
    }

    toast.success(`${row.name} is now ${nextEnabled ? "ON" : "OFF"}.`);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const keyToUse =
      newKey.trim() ||
      newName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

    startCreate(async () => {
      const res = await createFeatureFlagAction({
        name: newName,
        key: keyToUse,
        description: newDescription,
        enabled: newEnabled,
      });
      if (!res.ok) {
        toast.error(res.error || "Could not create feature flag.");
        return;
      }

      toast.success(`Feature flag "${keyToUse}" created.`);
      setNewName("");
      setNewKey("");
      setNewDescription("");
      setNewEnabled(false);
      setCreateOpen(false);
      window.location.reload();
    });
  };

  const handleDelete = async (row: FeatureFlagRow) => {
    if (!window.confirm(`Delete custom feature flag "${row.name}" (${row.key})?`)) return;
    setPendingId(row.id);
    const res = await deleteFeatureFlagAction(row.id);
    setPendingId(null);
    if (!res.ok) {
      toast.error(res.error || "Failed to delete flag.");
      return;
    }
    setFlags((prev) => prev.filter((f) => f.id !== row.id));
    toast.success(`Deleted "${row.name}".`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Changes take effect immediately across the mobile app and API—no redeployment required.
        </p>

        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger
            render={
              <Button size="sm" className="gap-1.5">
                <Plus className="size-4" />
                New Feature Flag
              </Button>
            }
          />
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <SlidersHorizontal className="size-4 text-primary" />
                Create Feature Flag
              </DialogTitle>
              <DialogDescription>
                Add a new toggleable feature flag for mobile or web rollouts.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreate} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <Label htmlFor="ff-name">Display Name</Label>
                <Input
                  id="ff-name"
                  required
                  value={newName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewName(val);
                    if (!newKey) {
                      setNewKey(
                        val
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "_")
                          .replace(/^_+|_+$/g, ""),
                      );
                    }
                  }}
                  placeholder="e.g. Shift Swap Requests"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ff-key">Flag Key (snake_case)</Label>
                <Input
                  id="ff-key"
                  required
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="e.g. shift_swap_requests"
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ff-desc">Description</Label>
                <Input
                  id="ff-desc"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="What does this toggle control?"
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border p-3">
                <Label htmlFor="ff-enabled" className="text-sm cursor-pointer">
                  Enable immediately
                </Label>
                <Switch
                  id="ff-enabled"
                  checked={newEnabled}
                  onChange={(e) => setNewEnabled(e.target.checked)}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={isCreating}>
                  {isCreating ? <Loader2 className="size-4 animate-spin" /> : "Create Flag"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-xs font-medium text-muted-foreground">
              <th className="px-4 py-3">Feature</th>
              <th className="px-4 py-3">Key</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Updated</th>
              <th className="px-4 py-3 text-right">Toggle</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {flags.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No feature flags created yet.
                </td>
              </tr>
            ) : (
              flags.map((row) => (
                <tr key={row.id} className="hover:bg-muted/20 transition-colors">
                  <td className="px-4 py-3.5 align-top">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{row.name}</span>
                      {row.isSystem && (
                        <Badge variant="outline" className="text-[10px]">
                          Built-in
                        </Badge>
                      )}
                    </div>
                    {row.description ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">{row.description}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <code className="rounded bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                      {row.key}
                    </code>
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <Badge
                      variant={row.enabled ? "default" : "secondary"}
                      className={
                        row.enabled
                          ? "bg-emerald-600 hover:bg-emerald-600 text-white"
                          : "text-muted-foreground"
                      }
                    >
                      {row.enabled ? "Enabled" : "Disabled"}
                    </Badge>
                  </td>
                  <td className="px-4 py-3.5 align-top text-xs text-muted-foreground">
                    <div>{row.updatedAt}</div>
                    {row.updatedBy ? (
                      <div className="text-[11px] opacity-80">by {row.updatedBy}</div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3.5 align-top">
                    <div className="flex items-center justify-end gap-2">
                      <Switch
                        checked={row.enabled}
                        disabled={pendingId === row.id}
                        onChange={(e) => handleToggle(row, e.target.checked)}
                        aria-label={`Toggle ${row.name}`}
                      />
                      {!row.isSystem && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={pendingId === row.id}
                          onClick={() => handleDelete(row)}
                          title="Delete flag"
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
