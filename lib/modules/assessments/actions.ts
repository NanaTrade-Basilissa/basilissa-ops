"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auditActorFrom, requirePermission } from "@/lib/modules/identity/server";
import { fieldErrorsFrom, type FormState } from "@/lib/platform/forms";
import { prisma } from "@/lib/platform/prisma";

/**
 * `FormState` already includes undefined, so intersecting with it would make
 * the whole type non-optional. Extend the non-null half and re-add undefined —
 * the same shape `PolicyFormState` uses.
 */
export type AssessmentFormState =
  | (NonNullable<FormState> & { saved?: boolean })
  | undefined;
import { getEnv, isEmailConfigured } from "@/lib/platform/env";
import { enqueue } from "@/lib/platform/jobs";
import { rateLimit } from "@/lib/platform/rate-limit";
import { cookies, headers } from "next/headers";
import {
  assessmentDetailsSchema,
  answerSchema,
  invitationSchema,
  publicDeclarationSchema,
  publicLinkConfigSchema,
  questionSchema,
  sectionSchema,
} from "./validation";
import {
  addQuestion,
  addSection,
  closeAssessment,
  createAssessment,
  deleteAssessment,
  deleteQuestion,
  publishAssessment,
  updateAssessmentDetails,
  updateQuestion,
  updateSection,
} from "./authoring";
import {
  getPublicAssessment,
  hashInvitationToken,
  issueInvitation,
  issueInvitations,
  resendInvitation,
  revokeInvitation,
  setPublicLinkConfig,
  startPublicAttempt,
  type IssuedInvitation,
} from "./invitations";
import { ASSESSMENT_INVITATION_SEND } from "./jobs";
import {
  advanceQuestion,
  declareIdentity,
  recordIntegrityEvent,
  saveAnswer,
  submitResponse,
} from "./taking";
import type { IntegrityEvent } from "./exam-utils";

// ---------------------------------------------------------------------------
// HR side. Everything here re-checks the permission: a Server Action is
// reachable by direct POST without the page in front of it.
// ---------------------------------------------------------------------------

export async function createAssessmentAction(
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const parsed = assessmentDetailsSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || undefined,
    showScoreToTaker: formData.get("showScoreToTaker") === "on",
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const created = await createAssessment(parsed.data, auditActorFrom(actor));
  revalidatePath("/admin/assessments");
  redirect(`/admin/assessments/${created.assessmentId}`);
}

export async function updateAssessmentAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const parsed = assessmentDetailsSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || undefined,
    showScoreToTaker: formData.get("showScoreToTaker") === "on",
    passMarkPercent: formData.get("passMarkPercent") || undefined,
    invitationsExpire: formData.get("invitationsExpire") === "on",
    invitationTtlHours: formData.get("invitationTtlHours") || undefined,
    secondsPerQuestion: formData.get("secondsPerQuestion") || undefined,
    oneQuestionAtATime: formData.get("oneQuestionAtATime") === "on",
    shuffleQuestions: formData.get("shuffleQuestions") === "on",
    shuffleOptions: formData.get("shuffleOptions") === "on",
    drawCount: formData.get("drawCount") || undefined,
    enforceAppSwitchLimit: formData.get("enforceAppSwitchLimit") === "on",
    blockCopySelect: formData.get("blockCopySelect") === "on",
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await updateAssessmentDetails(assessmentId, parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

/** Turns the public link on/off and sets its identity modes. */
export async function updatePublicLinkAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const parsed = publicLinkConfigSchema.safeParse({
    enabled: formData.get("enabled") === "on",
    nameMode: formData.get("nameMode"),
    emailMode: formData.get("emailMode"),
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await setPublicLinkConfig(assessmentId, parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message ?? "Could not update the public link." };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function addSectionAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const parsed = sectionSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await addSection(assessmentId, parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function updateSectionAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const parsed = sectionSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await updateSection(
    String(formData.get("sectionId") ?? ""),
    parsed.data,
    auditActorFrom(actor),
  );
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function addQuestionAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  // Option rows arrive as parallel arrays from the form.
  const texts = formData.getAll("optionText").map(String);
  const correctIndexes = new Set(formData.getAll("optionCorrect").map((v) => String(v)));

  const parsed = questionSchema.safeParse({
    sectionId: formData.get("sectionId"),
    kind: formData.get("kind"),
    text: formData.get("text"),
    points: formData.get("points"),
    required: formData.get("required") === "on",
    options: texts
      .map((text, index) => ({ text, isCorrect: correctIndexes.has(String(index)) }))
      .filter((option) => option.text.trim().length > 0),
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await addQuestion(parsed.data.sectionId, parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function updateQuestionAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");

  const questionId = String(formData.get("questionId") ?? "");
  const texts = formData.getAll("optionText").map(String);
  const correctIndexes = new Set(formData.getAll("optionCorrect").map((v) => String(v)));

  const parsed = questionSchema.safeParse({
    sectionId: formData.get("sectionId"),
    kind: formData.get("kind"),
    text: formData.get("text"),
    points: formData.get("points"),
    required: formData.get("required") === "on",
    options: texts
      .map((text, index) => ({ text, isCorrect: correctIndexes.has(String(index)) }))
      .filter((option) => option.text.trim().length > 0),
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await updateQuestion(questionId, parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function deleteQuestionAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");
  const outcome = await deleteQuestion(
    String(formData.get("questionId") ?? ""),
    auditActorFrom(actor),
  );
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function publishAssessmentAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  _formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");
  const outcome = await publishAssessment(assessmentId, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function closeAssessmentAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  _formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");
  const outcome = await closeAssessment(assessmentId, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

export async function deleteAssessmentAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  _formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");
  const outcome = await deleteAssessment(assessmentId, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  revalidatePath("/admin/assessments");
  redirect("/admin/assessments");
}

export type InviteState =
  | {
      error?: string;
      fieldErrors?: Record<string, string>;
      /**
       * Shown once. The link IS the credential, so it is displayed rather than
       * stored anywhere readable — HR copies it into whatever they use to
       * reach that person.
       */
      link?: { url: string; name: string; expiresAt: string | null; emailed: boolean };
    }
  | undefined;

/**
 * Enqueues the invitation email when there is an address to send it to and
 * email is actually configured. Either way the link is still returned to the
 * caller — HR needs it when there is no address, and it is the fallback when
 * there is one but sending is not set up, so nothing is silently lost.
 */
async function maybeEnqueueInvitationEmail(invitation: IssuedInvitation): Promise<boolean> {
  if (!invitation.inviteeEmail || !isEmailConfigured()) return false;

  await enqueue(ASSESSMENT_INVITATION_SEND, {
    email: invitation.inviteeEmail,
    token: invitation.token,
    expiresAt: invitation.expiresAt?.toISOString() ?? null,
    assessmentTitle: invitation.assessmentTitle,
    inviteeName: invitation.inviteeName,
  });
  return true;
}

export async function inviteToAssessmentAction(
  assessmentId: string,
  _prev: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const actor = await requirePermission("assessment:write");

  const parsed = invitationSchema.safeParse({
    assessmentId,
    employeeId: formData.get("employeeId") || undefined,
    name: formData.get("name") || undefined,
    email: formData.get("email") || undefined,
  });
  if (!parsed.success) {
    return { error: "Please fix the errors below.", fieldErrors: fieldErrorsFrom(parsed.error) };
  }

  const outcome = await issueInvitation(parsed.data, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  const emailed = await maybeEnqueueInvitationEmail(outcome.invitation);

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return {
    link: {
      url: `${getEnv().NEXT_PUBLIC_APP_URL}/assessment/${encodeURIComponent(outcome.invitation.token)}`,
      name: outcome.invitation.inviteeName,
      expiresAt: outcome.invitation.expiresAt?.toISOString() ?? null,
      emailed,
    },
  };
}

/**
 * Sends a fresh link and withdraws the one it replaces.
 *
 * Not a re-send of the original: only its hash is stored, so the original
 * token cannot be recovered. `resendInvitation` issues a new invitation and
 * revokes the old one, in that order, so a person is never left holding two
 * live links — or, if issuing fails, zero.
 */
export async function resendInvitationAction(
  assessmentId: string,
  _prev: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const actor = await requirePermission("assessment:write");

  const invitationId = String(formData.get("invitationId") ?? "");
  if (!invitationId) return { error: "Nothing to resend." };

  const outcome = await resendInvitation(invitationId, auditActorFrom(actor));
  if (!outcome.ok) return { error: outcome.message };

  const emailed = await maybeEnqueueInvitationEmail(outcome.invitation);

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return {
    link: {
      url: `${getEnv().NEXT_PUBLIC_APP_URL}/assessment/${encodeURIComponent(outcome.invitation.token)}`,
      name: outcome.invitation.inviteeName,
      expiresAt: outcome.invitation.expiresAt?.toISOString() ?? null,
      emailed,
    },
  };
}

export type BulkInviteState =
  | {
      error?: string;
      summary?: {
        invited: number;
        emailed: number;
        failures: { name: string; message: string }[];
      };
    }
  | undefined;

/** Sends one assessment to a whole branch or team in a single submit. */
export async function inviteManyToAssessmentAction(
  assessmentId: string,
  _prev: BulkInviteState,
  formData: FormData,
): Promise<BulkInviteState> {
  const actor = await requirePermission("assessment:write");

  const employeeIds = [...new Set(formData.getAll("employeeId").map(String).filter(Boolean))];
  if (employeeIds.length === 0) return { error: "Choose at least one person." };

  const { invitations, failures } = await issueInvitations(
    assessmentId,
    employeeIds,
    auditActorFrom(actor),
  );

  let emailed = 0;
  for (const invitation of invitations) {
    if (await maybeEnqueueInvitationEmail(invitation)) emailed += 1;
  }

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { summary: { invited: invitations.length, emailed, failures } };
}

export async function revokeInvitationAction(
  assessmentId: string,
  _prev: AssessmentFormState,
  formData: FormData,
): Promise<AssessmentFormState> {
  const actor = await requirePermission("assessment:write");
  const outcome = await revokeInvitation(
    String(formData.get("invitationId") ?? ""),
    auditActorFrom(actor),
  );
  if (!outcome.ok) return { error: outcome.message ?? "Could not withdraw that link." };

  revalidatePath(`/admin/assessments/${assessmentId}`);
  return { saved: true };
}

// ---------------------------------------------------------------------------
// Public side. No session; the token is the whole credential, so every action
// takes it and re-resolves it. Rate limited because these are unauthenticated
// endpoints that write.
// ---------------------------------------------------------------------------

async function clientIp(): Promise<string> {
  const headerList = await headers();
  const forwarded = headerList.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return headerList.get("x-real-ip")?.trim() ?? "unknown";
}

export type DeclarationState = { error?: string; done?: boolean } | undefined;

export async function declareIdentityAction(
  token: string,
  _prev: DeclarationState,
  formData: FormData,
): Promise<DeclarationState> {
  const limit = await rateLimit(`assessment-declare:${await clientIp()}`, 30, 15 * 60 * 1000);
  if (!limit.success) return { error: "Too many attempts. Please try again shortly." };

  // Validated inside `declareIdentity`, not here: which fields are required,
  // optional or not asked at all depends on the invitation (personal vs. a
  // public link's configured modes), which only a DB lookup can resolve.
  const outcome = await declareIdentity(token, {
    name: formData.get("name"),
    email: formData.get("email"),
  });
  if (!outcome.ok) return { error: outcome.error ?? "This link is no longer usable." };

  // The mismatch is NOT reported back. Telling the taker their name did not
  // match the invitation teaches whoever is sitting it on somebody's behalf
  // exactly what to type instead.
  revalidatePath(`/assessment/${token}`);
  return { done: true };
}

export async function startPublicAssessmentAction(
  publicLinkToken: string,
  _prev: DeclarationState,
  formData: FormData,
): Promise<DeclarationState> {
  const limit = await rateLimit(`assessment-public-start:${await clientIp()}`, 30, 15 * 60 * 1000);
  if (!limit.success) return { error: "Too many attempts. Please try again shortly." };

  const assessmentOutcome = await getPublicAssessment(publicLinkToken);
  if (!assessmentOutcome.ok) return { error: assessmentOutcome.message };

  const { identity } = assessmentOutcome.assessment;
  const parsed = publicDeclarationSchema(identity.nameMode, identity.emailMode).safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check what you entered." };
  }

  const phone = formData.get("phone") ? String(formData.get("phone")).trim() : undefined;
  const courseId = formData.get("courseId") ? String(formData.get("courseId")).trim() : undefined;

  const cookieStore = await cookies();
  const existingActiveToken = cookieStore.get(`assessment_active_${assessmentOutcome.assessment.id}`)?.value;
  if (existingActiveToken) {
    const existing = await prisma.assessmentInvitation.findUnique({
      where: { tokenHash: hashInvitationToken(existingActiveToken) },
      select: {
        revokedAt: true,
        response: { select: { submittedAt: true } },
      },
    });
    if (existing && !existing.revokedAt && existing.response && !existing.response.submittedAt) {
      redirect(`/assessment/${encodeURIComponent(existingActiveToken)}`);
    }
  }

  if (phone && courseId) {
    const cleanDigits = phone.replace(/\D/g, "");
    const possible = [
      phone,
      cleanDigits,
      cleanDigits.startsWith("233") ? "0" + cleanDigits.slice(3) : cleanDigits,
      cleanDigits.startsWith("0") ? "233" + cleanDigits.slice(1) : cleanDigits,
    ];
    const emp = await prisma.employee.findFirst({
      where: { phone: { in: possible } },
      select: { id: true },
    });
    if (emp) {
      const assignment = await prisma.trainingAssignment.findUnique({
        where: { courseId_employeeId: { courseId, employeeId: emp.id } },
        select: { quizAttemptToken: true },
      });
      if (assignment?.quizAttemptToken) {
        const existing = await prisma.assessmentInvitation.findUnique({
          where: { tokenHash: hashInvitationToken(assignment.quizAttemptToken) },
          select: {
            revokedAt: true,
            response: { select: { submittedAt: true } },
          },
        });
        if (existing && !existing.revokedAt && existing.response && !existing.response.submittedAt) {
          cookieStore.set(`assessment_active_${assessmentOutcome.assessment.id}`, assignment.quizAttemptToken, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/",
            maxAge: 60 * 60 * 24,
          });
          redirect(`/assessment/${encodeURIComponent(assignment.quizAttemptToken)}`);
        }
      }
    }
  }

  const outcome = await startPublicAttempt(publicLinkToken, {
    name: parsed.data.name,
    email: parsed.data.email || null,
    phone,
    courseId,
  });
  if (!outcome.ok) return { error: outcome.message };

  cookieStore.set(`assessment_active_${assessmentOutcome.assessment.id}`, outcome.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24, // 24 hours
  });

  redirect(`/assessment/${encodeURIComponent(outcome.token)}`);
}

export type AnswerState = { error?: string; savedQuestionId?: string } | undefined;

export async function saveAnswerAction(
  token: string,
  _prev: AnswerState,
  formData: FormData,
): Promise<AnswerState> {
  const limit = await rateLimit(`assessment-answer:${await clientIp()}`, 600, 60 * 60 * 1000);
  if (!limit.success) return { error: "Too many changes at once. Please slow down." };

  const parsed = answerSchema.safeParse({
    questionId: formData.get("questionId"),
    selectedOptionIds: formData.getAll("optionId").map(String),
    text: formData.get("text") ? String(formData.get("text")) : undefined,
  });
  if (!parsed.success) return { error: "That answer could not be saved." };

  const outcome = await saveAnswer(token, parsed.data);
  if (!outcome.ok) return { error: "This link is no longer usable." };

  return { savedQuestionId: parsed.data.questionId };
}

export type SubmitState =
  | { error?: string; unanswered?: string[] }
  | undefined;

export async function submitAssessmentAction(
  token: string,
  _prev: SubmitState,
  formData?: FormData,
): Promise<SubmitState> {
  const limit = await rateLimit(`assessment-submit:${await clientIp()}`, 20, 15 * 60 * 1000);
  if (!limit.success) return { error: "Too many attempts. Please try again shortly." };

  if (formData) {
    const rawPayload = formData.get("answersPayload");
    if (typeof rawPayload === "string" && rawPayload.trim()) {
      try {
        const payload = JSON.parse(rawPayload) as Record<string, { options: string[]; text: string }>;
        for (const [questionId, ans] of Object.entries(payload)) {
          if (ans.options.length > 0 || (ans.text && ans.text.trim().length > 0)) {
            await saveAnswer(token, {
              questionId,
              selectedOptionIds: ans.options,
              text: ans.text,
            });
          }
        }
      } catch {
        // Proceed to submitResponse
      }
    }
  }

  const force = formData?.get("force") === "true";
  const autoSubmitReason = formData?.get("autoSubmitReason")
    ? String(formData.get("autoSubmitReason"))
    : undefined;

  const outcome = await submitResponse(token, { force, autoSubmitReason });
  if (!outcome.ok) {
    return { error: outcome.message, unanswered: "unanswered" in outcome ? outcome.unanswered : undefined };
  }

  redirect(`/assessment/${token}/done`);
}

export async function advanceQuestionAction(
  token: string,
  fromIndex: number,
): Promise<{
  ok: boolean;
  currentQuestionIndex?: number;
  currentQuestionStartedAt?: string;
  reachedEnd?: boolean;
}> {
  const limit = await rateLimit(`assessment-advance:${await clientIp()}`, 600, 60 * 60 * 1000);
  if (!limit.success) return { ok: false };
  return advanceQuestion(token, fromIndex);
}

export async function recordIntegrityEventAction(
  token: string,
  event: IntegrityEvent,
): Promise<{ ok: boolean; appSwitchCount: number; autoSubmitted: boolean }> {
  const limit = await rateLimit(`assessment-integrity:${await clientIp()}`, 600, 60 * 60 * 1000);
  if (!limit.success) return { ok: false, appSwitchCount: 0, autoSubmitted: false };
  return recordIntegrityEvent(token, event);
}
