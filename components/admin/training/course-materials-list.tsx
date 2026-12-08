"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileVideo,
  FileImage,
  FileText,
  GraduationCap,
  Play,
  Eye,
  Trash2,
  ExternalLink,
  GripVertical,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  removeCourseMaterialAction,
  reorderCourseMaterialsAction,
} from "@/lib/modules/training/actions";
import type { TrainingMaterialItem } from "@/lib/modules/training/types";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number | null): string {
  if (!bytes) return "—";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function CourseMaterialsList({
  courseId,
  materials,
  onDeleted,
}: {
  courseId: string;
  materials: TrainingMaterialItem[];
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<TrainingMaterialItem[]>(materials);
  const [previewMaterial, setPreviewMaterial] = useState<TrainingMaterialItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const [prevMaterials, setPrevMaterials] = useState<TrainingMaterialItem[]>(materials);
  if (prevMaterials !== materials) {
    setPrevMaterials(materials);
    setItems(materials);
  }

  async function handleDelete(material: TrainingMaterialItem) {
    const isAssessment = material.type === "ASSESSMENT";
    const msg = isAssessment
      ? `Detach "${material.title}" from this course? The assessment itself will not be deleted.`
      : `Are you sure you want to delete "${material.title}"? The file will be removed from storage.`;
    if (!confirm(msg)) {
      return;
    }

    setDeletingId(material.id);
    try {
      const res = await removeCourseMaterialAction(material.id);
      if (res.success) {
        toast.success(isAssessment ? "Assessment detached from course." : "Material deleted.");
        onDeleted?.();
        router.refresh();
      } else {
        toast.error(res.error || "Failed to delete material");
      }
    } catch {
      toast.error("Error deleting material");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDrop(targetId: string) {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }

    const fromIndex = items.findIndex((i) => i.id === draggedId);
    const toIndex = items.findIndex((i) => i.id === targetId);
    if (fromIndex === -1 || toIndex === -1) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }

    const previous = items;
    const next = [...items];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    // Optimistic UI update
    setItems(next);
    setDraggedId(null);
    setDragOverId(null);
    setReordering(true);

    try {
      const res = await reorderCourseMaterialsAction({
        courseId,
        orderedMaterialIds: next.map((m) => m.id),
      });
      if (res.success) {
        toast.success("Material order saved.");
        router.refresh();
      } else {
        setItems(previous);
        toast.error(res.error || "Failed to reorder materials.");
      }
    } catch {
      setItems(previous);
      toast.error("Failed to reorder materials.");
    } finally {
      setReordering(false);
    }
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card/40 p-8 text-center">
        <p className="text-xs text-muted-foreground">
          No course materials added yet. Use <span className="font-medium text-foreground">Add Material</span> above to upload a video, PDF, image, or attach an assessment.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2.5">
        {items.map((item, index) => {
          const isVideo = item.type === "VIDEO";
          const isImage = item.type === "IMAGE";
          const isPdf = item.type === "PDF";
          const isAssessment = item.type === "ASSESSMENT";
          const isDragging = draggedId === item.id;
          const isDragOver = dragOverId === item.id && draggedId !== item.id;

          return (
            <div
              key={item.id}
              draggable={!reordering}
              onDragStart={(e) => {
                setDraggedId(item.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (dragOverId !== item.id) setDragOverId(item.id);
              }}
              onDragLeave={() => {
                if (dragOverId === item.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                void handleDrop(item.id);
              }}
              onDragEnd={() => {
                setDraggedId(null);
                setDragOverId(null);
              }}
              className={cn(
                "flex items-center justify-between rounded-xl border border-border bg-card p-3.5 shadow-xs transition-all hover:border-primary/30",
                isDragging && "opacity-40",
                isDragOver && "border-primary ring-2 ring-primary/20",
              )}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  title="Drag to reorder"
                  className="cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-foreground shrink-0"
                >
                  <GripVertical className="size-4" />
                </div>

                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">
                  {index + 1}
                </span>

                <div
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-lg",
                    isAssessment ? "bg-emerald-500/10" : "bg-muted/60",
                  )}
                >
                  {isVideo && <FileVideo className="size-5 text-blue-600" />}
                  {isImage && <FileImage className="size-5 text-emerald-600" />}
                  {isPdf && <FileText className="size-5 text-red-600" />}
                  {isAssessment && <GraduationCap className="size-5 text-emerald-600" />}
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="truncate text-xs font-semibold">{item.title}</h4>
                    <Badge
                      variant={isAssessment ? "secondary" : "outline"}
                      className={cn(
                        "text-[10px] uppercase font-mono px-1.5 py-0",
                        isAssessment &&
                          "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
                      )}
                    >
                      {item.type}
                    </Badge>
                    {isAssessment && item.passScorePercent && (
                      <span className="text-[10px] font-medium text-muted-foreground">
                        Pass: {item.passScorePercent}%
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="truncate text-[11px] text-muted-foreground mt-0.5">
                      {item.description}
                    </p>
                  )}
                  {!isAssessment && (
                    <div className="flex items-center gap-2 text-[10px] text-muted-foreground mt-0.5">
                      <span>{formatBytes(item.fileSize)}</span>
                      {item.durationSeconds && (
                        <span>• {Math.round(item.durationSeconds / 60)} mins</span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 ml-3">
                {isAssessment && item.assessmentId ? (
                  <Link
                    href={`/admin/assessments/${item.assessmentId}`}
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "h-8 gap-1 text-xs",
                    )}
                  >
                    <ExternalLink className="size-3" />
                    Open Quiz
                  </Link>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1 text-xs"
                    onClick={() => setPreviewMaterial(item)}
                  >
                    {isVideo ? <Play className="size-3" /> : <Eye className="size-3" />}
                    Preview
                  </Button>
                )}

                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => handleDelete(item)}
                  disabled={deletingId === item.id}
                >
                  {deletingId === item.id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="size-3.5" />
                  )}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Preview Dialog (Files only) */}
      <Dialog
        open={Boolean(previewMaterial)}
        onOpenChange={(open) => !open && setPreviewMaterial(null)}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-base">{previewMaterial?.title}</DialogTitle>
          </DialogHeader>
          {previewMaterial && (
            <div className="mt-2">
              {previewMaterial.type === "VIDEO" && (
                <video
                  src={previewMaterial.fileUrl}
                  controls
                  className="max-h-[70vh] w-full rounded-lg bg-black"
                />
              )}
              {previewMaterial.type === "IMAGE" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewMaterial.fileUrl}
                  alt={previewMaterial.title}
                  className="max-h-[70vh] w-full rounded-lg object-contain"
                />
              )}
              {previewMaterial.type === "PDF" && (
                <iframe
                  src={previewMaterial.fileUrl}
                  title={previewMaterial.title}
                  className="h-[70vh] w-full rounded-lg border border-border"
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
