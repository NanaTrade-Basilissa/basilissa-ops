"use client";

import { Download, QrCode } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { CopyLinkButton } from "@/components/admin/copy-link-button";
import { cn } from "@/lib/utils";

export function StaffVoiceQrButton({
  staffVoiceUrl,
  surveyId,
  title = "Basilissa Staff Voice QR Code",
}: {
  staffVoiceUrl: string;
  surveyId?: string;
  title?: string;
}) {
  const qrSrc = surveyId
    ? `/api/admin/staff-voice/qr?surveyId=${encodeURIComponent(surveyId)}`
    : "/api/admin/staff-voice/qr";
  const downloadHref = surveyId
    ? `/api/admin/staff-voice/qr?surveyId=${encodeURIComponent(surveyId)}&download=1`
    : "/api/admin/staff-voice/qr?download=1";

  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="outline" size="sm" />}>
        <QrCode className="size-4" /> Staff Voice QR
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Share or print this QR code for staff to submit 100% anonymous employee feedback.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3">
          <div className="overflow-hidden rounded-lg border border-border bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- dynamically generated PNG */}
            <img
              src={qrSrc}
              alt={`QR code for ${title}`}
              width={210}
              height={210}
            />
          </div>
          <CopyLinkButton url={staffVoiceUrl} />
          <a
            href={downloadHref}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}
          >
            <Download className="size-4" /> Download QR PNG
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
