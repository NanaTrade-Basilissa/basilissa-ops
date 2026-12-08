"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  FileUp,
  GraduationCap,
  Loader2,
  Plus,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CourseMaterialsUploader } from "@/components/admin/training/course-materials-uploader";
import { attachAssessmentMaterialAction } from "@/lib/modules/training/actions";

export function CourseAddMaterialMenu({
  courseId,
  assessments,
}: {
  courseId: string;
  assessments: { id: string; title: string; status: string }[];
}) {
  const router = useRouter();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);

  // Attach Assessment form state
  const [selectedAssessmentId, setSelectedAssessmentId] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [passScorePercent, setPassScorePercent] = useState("80");
  const [attaching, setAttaching] = useState(false);

  async function handleAttachAssessment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAssessmentId) {
      toast.error("Please select an assessment to attach.");
      return;
    }

    setAttaching(true);
    try {
      const res = await attachAssessmentMaterialAction({
        courseId,
        assessmentId: selectedAssessmentId,
        title: customTitle.trim() || undefined,
        passScorePercent: parseInt(passScorePercent, 10) || 80,
      });

      if (res.success) {
        toast.success(res.message || "Assessment attached to course.");
        setAttachOpen(false);
        setSelectedAssessmentId("");
        setCustomTitle("");
        setPassScorePercent("80");
        router.refresh();
      } else {
        toast.error(res.error || "Failed to attach assessment.");
      }
    } catch {
      toast.error("Failed to attach assessment.");
    } finally {
      setAttaching(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button size="sm" className="h-8 gap-1.5 text-xs">
              <Plus className="size-3.5" />
              Add Material
              <ChevronDown className="size-3.5 opacity-80" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onClick={() => setUploadOpen(true)} className="gap-2 cursor-pointer">
            <FileUp className="size-4 text-blue-600" />
            <div>
              <p className="text-xs font-medium">Upload File</p>
              <p className="text-[11px] text-muted-foreground">Video, PDF, or Image</p>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setAttachOpen(true)} className="gap-2 cursor-pointer">
            <GraduationCap className="size-4 text-emerald-600" />
            <div>
              <p className="text-xs font-medium">Attach Assessment</p>
              <p className="text-[11px] text-muted-foreground">Link a quiz or exam</p>
            </div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Upload File Dialog */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Upload Training File</DialogTitle>
            <DialogDescription className="text-xs">
              Add a video lesson (MP4, MOV), SOP document (PDF), or reference image (JPG, PNG).
            </DialogDescription>
          </DialogHeader>
          <CourseMaterialsUploader
            courseId={courseId}
            onUploaded={() => {
              setUploadOpen(false);
              router.refresh();
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Attach Assessment Dialog */}
      <Dialog open={attachOpen} onOpenChange={setAttachOpen}>
        <DialogContent className="max-w-md">
          <form onSubmit={handleAttachAssessment}>
            <DialogHeader>
              <DialogTitle className="text-base font-semibold">Attach Assessment</DialogTitle>
              <DialogDescription className="text-xs">
                Add an assessment directly into this course&apos;s material sequence. You can attach
                more than one assessment and drag to arrange the order.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4 text-sm">
              <div className="space-y-1.5">
                <Label htmlFor="attachAssessmentSelect" className="text-xs font-medium">
                  Select Assessment
                </Label>
                <select
                  id="attachAssessmentSelect"
                  value={selectedAssessmentId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedAssessmentId(nextId);
                    const found = assessments.find((a) => a.id === nextId);
                    if (found && !customTitle) {
                      setCustomTitle(found.title);
                    }
                  }}
                  required
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <option value="">Choose an assessment...</option>
                  {assessments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.status})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="attachCustomTitle" className="text-xs font-medium">
                  Display Title <span className="text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="attachCustomTitle"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Defaults to the assessment title"
                  className="h-9"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="attachPassScore" className="text-xs font-medium">
                  Pass Mark (%)
                </Label>
                <Input
                  id="attachPassScore"
                  type="number"
                  min={1}
                  max={100}
                  value={passScorePercent}
                  onChange={(e) => setPassScorePercent(e.target.value)}
                  className="h-9 w-28"
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAttachOpen(false)}
                disabled={attaching}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={attaching || !selectedAssessmentId}
                className="gap-1.5"
              >
                {attaching && <Loader2 className="size-3.5 animate-spin" />}
                Attach Assessment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
