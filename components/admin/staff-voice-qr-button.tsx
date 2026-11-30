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

export function StaffVoiceQrButton({ staffVoiceUrl }: { staffVoiceUrl: string }) {
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="outline" size="sm" />}>
        <QrCode className="size-4" /> Staff Voice QR
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Basilissa Staff Voice QR Code</DialogTitle>
          <DialogDescription>
            Share or print this QR code for staff to submit 100% anonymous employee feedback.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3">
          <div className="overflow-hidden rounded-lg border border-border bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- dynamically generated PNG */}
            <img
              src="/api/admin/staff-voice/qr"
              alt="QR code for Basilissa Staff Voice anonymous feedback"
              width={210}
              height={210}
            />
          </div>
          <CopyLinkButton url={staffVoiceUrl} />
          <a
            href="/api/admin/staff-voice/qr?download=1"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}
          >
            <Download className="size-4" /> Download QR PNG
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
