"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Image as ImageIcon,
  Loader2,
  Mail,
  Megaphone,
  MessageSquare,
  Palette,
  Send,
  Smartphone,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type { FormState } from "@/lib/platform/forms";
import {
  previewAnnouncementAudienceAction,
  sendAnnouncementAction,
} from "@/lib/modules/announcements/actions";
import { REFUSAL_MESSAGES, type AudiencePreview } from "@/lib/modules/announcements/audience";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  AUDIENCE_LABELS,
  BANNER_BG_SWATCHES,
  BANNER_HOURS,
  DEFAULT_BANNER_BG_COLOR,
  DEFAULT_BANNER_HOURS,
  MAX_SMS_RECIPIENTS,
  type AudienceKind,
} from "@/lib/modules/announcements/constants";
import type { ComposeOptions } from "@/lib/modules/announcements/queries";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

function toggle(set: Set<string>, id: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return false;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

function FieldError({ message }: { message?: string }) {
  return message ? <p className="text-xs text-destructive">{message}</p> : null;
}

export function AnnouncementComposer({ options }: { options: ComposeOptions }) {
  const [state, formAction, isSending] = useActionState<FormState, FormData>(sendAnnouncementAction, undefined);
  const errors = state?.fieldErrors ?? {};
  const formRef = useRef<HTMLFormElement>(null);

  // Controlled, so a rejected send keeps what was typed: React resets
  // uncontrolled fields after every action.
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<AudienceKind>(options.canSendToAll ? "ALL" : "BRANCHES");
  const [branchIds, setBranchIds] = useState<Set<string>>(new Set());
  const [employeeIds, setEmployeeIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [sendPush, setSendPush] = useState(true);
  const [sendEmail, setSendEmail] = useState(false);
  const [sendSms, setSendSms] = useState(false);
  const [isUrgent, setIsUrgent] = useState(false);
  const [bannerHours, setBannerHours] = useState<number>(DEFAULT_BANNER_HOURS);
  const [bannerStyle, setBannerStyle] = useState<"color" | "image">("color");
  const [bannerBgColor, setBannerBgColor] = useState<string>(DEFAULT_BANNER_BG_COLOR);
  const [bannerImageUrl, setBannerImageUrl] = useState<string>("");
  const [isUploadingBanner, setIsUploadingBanner] = useState(false);
  const [bannerUploadError, setBannerUploadError] = useState<string | null>(null);
  const bannerFileInputRef = useRef<HTMLInputElement>(null);
  const [requiresAck, setRequiresAck] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function handleBannerFileUpload(file: File) {
    setIsUploadingBanner(true);
    setBannerUploadError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/announcements/upload-banner", {
        method: "POST",
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.publicUrl) {
        setBannerUploadError(data?.error || "Could not upload image.");
        return;
      }
      setBannerImageUrl(data.publicUrl);
    } catch {
      setBannerUploadError("Upload failed. Please try again.");
    } finally {
      setIsUploadingBanner(false);
    }
  }

  // The count is kept with the audience it was computed for, so choosing a
  // different audience never shows the previous one's number while the new one
  // loads.
  const [preview, setPreview] = useState<{ key: string; result: AudiencePreview } | null>(null);
  const [, startPreview] = useTransition();
  const previewRun = useRef(0);
  const audienceKey = `${kind}|${[...branchIds].sort().join(",")}|${[...employeeIds].sort().join(",")}`;

  const audienceReady =
    kind === "ALL" || (kind === "BRANCHES" && branchIds.size > 0) || (kind === "PEOPLE" && employeeIds.size > 0);

  // The recipient count, refreshed as the audience changes. Debounced, and a
  // stale answer is ignored so a slow response cannot overwrite a newer one.
  useEffect(() => {
    if (!audienceReady) {
      previewRun.current += 1;
      return;
    }
    const run = ++previewRun.current;
    const key = audienceKey;
    const timer = setTimeout(() => {
      startPreview(async () => {
        const result = await previewAnnouncementAudienceAction({
          audienceKind: kind,
          branchIds: [...branchIds],
          employeeIds: [...employeeIds],
        });
        if (run === previewRun.current) setPreview({ key, result });
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [audienceReady, audienceKey, kind, branchIds, employeeIds]);

  const shownPreview = audienceReady && preview?.key === audienceKey ? preview.result : null;

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options.employees;
    return options.employees.filter(
      (employee) =>
        employee.name.toLowerCase().includes(q) ||
        employee.employeeCode.toLowerCase().includes(q) ||
        employee.branchNames.some((name) => name.toLowerCase().includes(q)),
    );
  }, [options.employees, search]);

  function requestSend() {
    // A client-side miss still submits so the server explains it next to the
    // field; only a complete, addressable message gets the confirmation.
    if (!title.trim() || !body.trim() || !shownPreview?.ok) {
      formRef.current?.requestSubmit();
      return;
    }
    setConfirmOpen(true);
  }

  const recipients = shownPreview?.ok ? shownPreview.recipients : 0;

  return (
    <form ref={formRef} action={formAction} className="mx-auto w-full max-w-3xl space-y-6">
      {state?.error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {state.error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Message</CardTitle>
          <CardDescription>Staff read this in the app. Keep the title short; it is what a notification shows.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              name="title"
              required
              maxLength={ANNOUNCEMENT_TITLE_MAX}
              placeholder="e.g. Branch closed on Friday"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={Boolean(errors.title)}
            />
            <FieldError message={errors.title} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="body">Message</Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {body.length}/{ANNOUNCEMENT_BODY_MAX}
              </span>
            </div>
            <Textarea
              id="body"
              name="body"
              required
              rows={6}
              maxLength={ANNOUNCEMENT_BODY_MAX}
              placeholder="Write what staff need to know."
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-invalid={Boolean(errors.body)}
            />
            <FieldError message={errors.body} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Who is it for</CardTitle>
          <CardDescription>{AUDIENCE_LABELS[kind].description}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <input type="hidden" name="audienceKind" value={kind} />
          {[...branchIds].map((id) => (
            <input key={id} type="hidden" name="branchIds" value={id} />
          ))}
          {[...employeeIds].map((id) => (
            <input key={id} type="hidden" name="employeeIds" value={id} />
          ))}

          <Tabs value={kind} onValueChange={(value) => setKind(value as AudienceKind)}>
            <TabsList>
              {options.canSendToAll && <TabsTrigger value="ALL">Everyone</TabsTrigger>}
              <TabsTrigger value="BRANCHES">Branches</TabsTrigger>
              <TabsTrigger value="PEOPLE">People</TabsTrigger>
            </TabsList>
          </Tabs>

          {kind === "BRANCHES" && (
            <div className="space-y-2">
              {options.branches.length === 0 ? (
                <p className="text-sm text-muted-foreground">There are no branches you can send to.</p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {options.branches.map((branch) => (
                    <li key={branch.id}>
                      <label className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm hover:bg-muted/50">
                        <Checkbox
                          checked={branchIds.has(branch.id)}
                          onCheckedChange={(checked) => setBranchIds((current) => toggle(current, branch.id, checked))}
                        />
                        <span>{branch.name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <FieldError message={errors.branchIds} />
            </div>
          )}

          {kind === "PEOPLE" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input
                  type="search"
                  placeholder="Search by name, code or branch"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search employees"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEmployeeIds((current) => new Set([...current, ...filteredPeople.map((p) => p.id)]))}
                >
                  Select shown
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEmployeeIds(new Set())}>
                  Clear
                </Button>
              </div>
              <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
                {filteredPeople.length === 0 && (
                  <li className="px-3 py-4 text-sm text-muted-foreground">No one matches that search.</li>
                )}
                {filteredPeople.map((employee) => (
                  <li key={employee.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/50">
                      <Checkbox
                        checked={employeeIds.has(employee.id)}
                        onCheckedChange={(checked) => setEmployeeIds((current) => toggle(current, employee.id, checked))}
                      />
                      <span className="font-medium">{employee.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {employee.employeeCode}
                        {employee.branchNames.length > 0 && ` · ${employee.branchNames.join(", ")}`}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{employeeIds.size} selected</p>
              <FieldError message={errors.employeeIds} />
            </div>
          )}

          <div
            className="flex min-h-10 items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-sm"
            aria-live="polite"
          >
            <Users className="size-4 shrink-0 text-muted-foreground" />
            {!audienceReady ? (
              <span className="text-muted-foreground">Choose who it is for to see how many people it reaches.</span>
            ) : !shownPreview ? (
              <span className="text-muted-foreground">Counting…</span>
            ) : shownPreview.ok ? (
              <span>
                Reaches <strong>{shownPreview.recipients}</strong> {shownPreview.recipients === 1 ? "person" : "people"}.{" "}
                {shownPreview.withoutApp === 0
                  ? shownPreview.recipients === 1
                    ? "They have the app."
                    : "All of them have the app."
                  : `${shownPreview.withApp} ${shownPreview.withApp === 1 ? "has" : "have"} the app; ${shownPreview.withoutApp} will not see it on a phone.`}
              </span>
            ) : (
              <span className="text-destructive">
                {shownPreview.error === "NO_RECIPIENTS"
                  ? "Nobody active matches that audience."
                  : REFUSAL_MESSAGES[shownPreview.error]}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How it is delivered</CardTitle>
          <CardDescription>
            Everyone it reaches gets it in the notifications screen of the app, where it stays. Choose whether to
            alert their phone as well.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sendPush && <input type="hidden" name="sendPush" value="on" />}
          <div className="flex items-start gap-3">
            <Switch id="sendPush" checked={sendPush} onChange={(e) => setSendPush(e.target.checked)} />
            <div className="space-y-0.5">
              <Label htmlFor="sendPush" className="flex items-center gap-1.5">
                <Smartphone className="size-4" />
                Push notification
              </Label>
              <p className="text-xs text-muted-foreground">
                A short alert on their phone. People who have not installed the app are not reached.
              </p>
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3">
            <Switch id="sendEmail" name="sendEmail" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
            <div className="space-y-0.5">
              <Label htmlFor="sendEmail" className="flex items-center gap-1.5">
                <Mail className="size-4" />
                Email
              </Label>
              <p className="text-xs text-muted-foreground">
                Also email it to staff who have an address on file
                {shownPreview?.ok ? ` (${shownPreview.withEmail} of ${shownPreview.recipients})` : ""}.
              </p>
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3">
            <Switch id="sendSms" name="sendSms" checked={sendSms} onChange={(e) => setSendSms(e.target.checked)} />
            <div className="flex-1 space-y-1.5">
              <div className="space-y-0.5">
                <Label htmlFor="sendSms" className="flex items-center gap-1.5">
                  <MessageSquare className="size-4" />
                  SMS
                </Label>
                <p className="text-xs text-muted-foreground">
                  Also text it to staff who have a phone number on file. Off unless you choose it.
                </p>
              </div>
              {sendSms && (
                <div
                  role="alert"
                  className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <strong>SMS costs money for every message.</strong>{" "}
                    {shownPreview?.ok ? (
                      shownPreview.withPhone > MAX_SMS_RECIPIENTS ? (
                        <>
                          This would text {shownPreview.withPhone} people, over the limit of {MAX_SMS_RECIPIENTS} per
                          send, so it will be refused. Choose fewer people, or use push and email.
                        </>
                      ) : (
                        <>
                          This will text about {shownPreview.withPhone} {shownPreview.withPhone === 1 ? "person" : "people"}
                          {shownPreview.recipients - shownPreview.withPhone > 0
                            ? `; ${shownPreview.recipients - shownPreview.withPhone} have no phone number and are skipped`
                            : ""}
                          . Limit: {MAX_SMS_RECIPIENTS} per send. Push and email are free, so use them if they are enough.
                        </>
                      )
                    ) : (
                      <>Choose who it is for to see how many people would be texted. Limit: {MAX_SMS_RECIPIENTS} per send.</>
                    )}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3">
            <Switch id="requiresAck" name="requiresAck" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} />
            <div className="space-y-0.5">
              <Label htmlFor="requiresAck" className="flex items-center gap-1.5">
                <CheckCheck className="size-4" />
                Ask staff to confirm they have read it
              </Label>
              <p className="text-xs text-muted-foreground">
                They get an &ldquo;I&apos;ve read this&rdquo; button, and you see who has not tapped it.
              </p>
            </div>
          </div>

          {options.canSendToAll && (
            <div className="mt-5 flex items-start gap-3">
              <Switch id="isUrgent" name="isUrgent" checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} />
              <div className="flex-1 space-y-1.5">
                <div className="space-y-0.5">
                  <Label htmlFor="isUrgent" className="flex items-center gap-1.5">
                    <Megaphone className="size-4" />
                    Urgent: pin a banner in the app carousel
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Shown in the swipeable hero carousel at the top of the app. Multiple banners can stay active at once.
                  </p>
                </div>
                {isUrgent && (
                  <div className="mt-3 space-y-4 rounded-lg border bg-muted/20 p-4">
                    <input
                      type="hidden"
                      name="bannerImageUrl"
                      value={bannerStyle === "image" ? bannerImageUrl : ""}
                    />
                    <input
                      type="hidden"
                      name="bannerBgColor"
                      value={bannerStyle === "color" ? bannerBgColor : ""}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="text-muted-foreground">Keep the banner for</span>
                        <NativeSelect
                          name="bannerHours"
                          value={bannerHours}
                          onChange={(e) => setBannerHours(Number(e.target.value))}
                          className="w-32"
                        >
                          {BANNER_HOURS.map((hours) => (
                            <option key={hours} value={hours}>
                              {hours < 24 ? `${hours} hours` : `${hours / 24} ${hours === 24 ? "day" : "days"}`}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>

                      <div className="inline-flex rounded-md border bg-background p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setBannerStyle("color")}
                          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                            bannerStyle === "color"
                              ? "bg-foreground text-background"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Palette className="size-3.5" />
                          Color card
                        </button>
                        <button
                          type="button"
                          onClick={() => setBannerStyle("image")}
                          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                            bannerStyle === "image"
                              ? "bg-foreground text-background"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <ImageIcon className="size-3.5" />
                          Image banner
                        </button>
                      </div>
                    </div>

                    {bannerStyle === "color" ? (
                      <div className="space-y-2">
                        <Label className="text-xs text-muted-foreground">Card background color</Label>
                        <div className="flex flex-wrap items-center gap-2">
                          {BANNER_BG_SWATCHES.map((swatch) => {
                            const selected = bannerBgColor.toLowerCase() === swatch.hex.toLowerCase();
                            const light = isLightHexColor(swatch.hex);
                            return (
                              <button
                                key={swatch.hex}
                                type="button"
                                title={swatch.label}
                                onClick={() => setBannerBgColor(swatch.hex)}
                                className={`flex size-8 items-center justify-center rounded-full border-2 transition ${
                                  selected ? "scale-110 border-foreground" : "border-transparent"
                                }`}
                                style={{ backgroundColor: swatch.hex }}
                                aria-label={swatch.label}
                              >
                                {selected && (
                                  <Check className={`size-4 ${light ? "text-zinc-900" : "text-white"}`} />
                                )}
                              </button>
                            );
                          })}
                          <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                            <span>Custom</span>
                            <input
                              type="color"
                              value={bannerBgColor}
                              onChange={(e) => setBannerBgColor(e.target.value)}
                              className="size-4 cursor-pointer border-0 bg-transparent p-0"
                            />
                          </label>
                        </div>
                        <FieldError message={errors.bannerBgColor} />
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <Label className="text-xs text-muted-foreground">Banner image (JPG, PNG, WebP · max 5 MB)</Label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={bannerFileInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleBannerFileUpload(file);
                              e.target.value = "";
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isUploadingBanner}
                            onClick={() => bannerFileInputRef.current?.click()}
                          >
                            {isUploadingBanner ? (
                              <Loader2 className="size-4 animate-spin" />
                            ) : (
                              <Upload className="size-4" />
                            )}
                            {isUploadingBanner ? "Uploading..." : "Upload image"}
                          </Button>
                          {bannerImageUrl && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setBannerImageUrl("")}
                            >
                              <Trash2 className="size-4" />
                              Remove
                            </Button>
                          )}
                        </div>
                        <Input
                          type="url"
                          placeholder="Or paste an image URL (https://...)"
                          value={bannerImageUrl}
                          onChange={(e) => setBannerImageUrl(e.target.value)}
                        />
                        {bannerUploadError && <FieldError message={bannerUploadError} />}
                        <FieldError message={errors.bannerImageUrl} />
                      </div>
                    )}

                    {/* Live mobile carousel card preview */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-muted-foreground">App carousel preview</span>
                      {(() => {
                        const showImage = bannerStyle === "image" && Boolean(bannerImageUrl);
                        const lightBg = !showImage && isLightHexColor(bannerBgColor);
                        return (
                          <div
                            className="relative flex h-[172px] w-full max-w-sm flex-col justify-between overflow-hidden rounded-2xl p-5 shadow-sm"
                            style={{
                              backgroundColor: showImage ? "#18181B" : bannerBgColor,
                              color: showImage || !lightBg ? "#FFFFFF" : "#18181B",
                            }}
                          >
                            {showImage && (
                              <>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={bannerImageUrl}
                                  alt="Banner preview"
                                  className="absolute inset-0 size-full object-cover"
                                />
                                <div className="absolute inset-0 bg-black/45" />
                              </>
                            )}
                            <div className="relative z-10 text-[11px] font-bold tracking-wider uppercase opacity-80">
                              Announcement
                            </div>
                            <div className="relative z-10 space-y-1">
                              <div className="line-clamp-2 text-lg font-extrabold leading-tight">
                                {title.trim() || "Your banner headline"}
                              </div>
                              {!showImage && (
                                <div className="line-clamp-2 text-xs opacity-80">
                                  {body.trim() || "Short message preview appears here. Staff tap to read the full notice."}
                                </div>
                              )}
                            </div>
                            <div className="relative z-10 text-xs font-semibold opacity-80">
                              {requiresAck ? "Includes “I've read this” button" : "Tap to read full message"}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="button" onClick={requestSend} disabled={isSending}>
          {isSending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          Send announcement
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Send to {recipients} {recipients === 1 ? "person" : "people"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              An announcement cannot be edited or taken back once it is sent.
              {sendPush ? " Their phones will be alerted." : " It will appear in their notifications screen only."}
              {sendEmail && " It will be emailed."}
              {sendSms && shownPreview?.ok && ` It will be texted to about ${shownPreview.withPhone} people, which costs money.`}
              {isUrgent && " It will be pinned in the app's top hero carousel."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              Send
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
