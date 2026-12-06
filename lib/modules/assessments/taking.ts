import "server-only";
import { AssessmentQuestionKind, IdentityFieldMode, Prisma, TrainingMaterialType } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import { recordAuditBestEffort } from "@/lib/platform/audit";
import { enqueue } from "@/lib/platform/jobs";
import { scoped } from "@/lib/platform/logger";
import { hashInvitationToken } from "./invitations";
import { scoreResponse, unansweredRequired, type ScorableQuestion } from "./scoring";
import { publicDeclarationSchema } from "./validation";
import { MAX_FREE_TEXT_LENGTH } from "./constants";
import { ASSESSMENT_NOTIFY_HR } from "./jobs";
import {
  applyOptionOrder,
  buildAttemptSnapshot,
  parseIntegrityEvents,
  parseOptionOrders,
  parseQuestionOrder,
  type IntegrityEvent,
} from "./exam-utils";

/** Fixed shape a personal, HR-issued invitation always uses. */
const PERSONAL_IDENTITY_MODES = { nameMode: IdentityFieldMode.REQUIRED, emailMode: IdentityFieldMode.OPTIONAL };

const log = scoped("assessments.taking");

/**
 * The public path: no sign-in, the link is the whole credential.
 *
 * THE ANSWER KEY MUST NOT LEAVE THIS FILE. Everything a taking page renders
 * comes from `loadForTaking`, whose select lists are written out longhand and
 * never include `isCorrect`. A React Server Component serialises the props it
 * passes to the client, so one careless `include` would publish the answers to
 * anyone who opens developer tools — and nothing would look wrong.
 *
 * `assessment-answer-key.test.ts` asserts the string never appears here.
 */

export type TakingFailure =
  | "UNKNOWN"
  | "EXPIRED"
  | "REVOKED"
  | "ALREADY_SUBMITTED"
  | "CLOSED"
  | "LOCKED_MAX_ATTEMPTS"
  | "COOLDOWN_ACTIVE"
  | "MATERIALS_REVIEW_REQUIRED";

export type TrainingGateInfo = {
  courseTitle: string;
  attemptsCount: number;
  maxAttempts: number;
  nextAllowedAt?: string;
  pendingMaterials?: { id: string; title: string; type: TrainingMaterialType }[];
};

export type ExamConfig = {
  secondsPerQuestion: number | null;
  oneQuestionAtATime: boolean;
  enforceAppSwitchLimit: boolean;
  blockCopySelect: boolean;
  currentQuestionIndex: number;
  currentQuestionStartedAt: string | null;
  appSwitchCount: number;
  totalQuestions: number;
};

export type TakingQuestion = {
  id: string;
  sectionTitle?: string;
  kind: AssessmentQuestionKind;
  text: string;
  points: number;
  required: boolean;
  /** Never carries correctness. See the note above. */
  options: { id: string; text: string }[];
  selectedOptionIds: string[];
  text_answer: string | null;
};

export type TakingSection = {
  id: string;
  title: string;
  description: string | null;
  questions: TakingQuestion[];
};

export type TakingView = {
  invitationId: string;
  responseId: string;
  assessmentTitle: string;
  assessmentDescription: string | null;
  isPublic: boolean;
  inviteeName: string;
  declaredName: string | null;
  /** What the identity-declaration step should ask for — see `publicDeclarationSchema`. */
  identity: { nameMode: IdentityFieldMode; emailMode: IdentityFieldMode };
  examConfig: ExamConfig;
  sections: TakingSection[];
};

export type TakingOutcome =
  | { ok: true; view: TakingView }
  | { ok: false; reason: TakingFailure; message: string; gateInfo?: TrainingGateInfo };

/**
 * Checks whether an employee is currently blocked from starting a Training Course
 * quiz due to max attempts (supervisor reset required), 24h cooldown, or
 * unreviewed PDF/video materials after a prior failure.
 */
export async function checkTrainingQuizGate(
  employeeId: string,
  assessmentId: string,
): Promise<{ ok: true } | { ok: false; reason: TakingFailure; message: string; gateInfo: TrainingGateInfo }> {
  const course = await prisma.trainingCourse.findFirst({
    where: { quizAssessmentId: assessmentId },
    select: {
      id: true,
      title: true,
      maxQuizAttempts: true,
      quizCooldownHours: true,
      requireMaterialsReviewOnFail: true,
      materials: {
        where: { type: { in: [TrainingMaterialType.PDF, TrainingMaterialType.VIDEO] } },
        orderBy: { order: "asc" },
        select: { id: true, title: true, type: true },
      },
    },
  });
  if (!course) return { ok: true };

  const assignment = await prisma.trainingAssignment.findUnique({
    where: { courseId_employeeId: { courseId: course.id, employeeId } },
    include: { progress: { select: { materialId: true, isCompleted: true } } },
  });
  if (!assignment || assignment.quizPassed) return { ok: true };

  const baseInfo: TrainingGateInfo = {
    courseTitle: course.title,
    attemptsCount: assignment.quizAttemptsCount,
    maxAttempts: course.maxQuizAttempts,
  };

  if (assignment.quizLockedAt) {
    return {
      ok: false,
      reason: "LOCKED_MAX_ATTEMPTS",
      message: `You have used all ${course.maxQuizAttempts} attempts for "${course.title}". A supervisor must reset your attempts before you can try again.`,
      gateInfo: baseInfo,
    };
  }

  const now = new Date();
  if (assignment.nextQuizAllowedAt && assignment.nextQuizAllowedAt > now) {
    return {
      ok: false,
      reason: "COOLDOWN_ACTIVE",
      message: `Please wait before retrying "${course.title}". You can attempt the quiz again after the cooldown ends.`,
      gateInfo: {
        ...baseInfo,
        nextAllowedAt: assignment.nextQuizAllowedAt.toISOString(),
      },
    };
  }

  if (course.requireMaterialsReviewOnFail && assignment.lastQuizFailedAt && course.materials.length > 0) {
    const completedIds = new Set(
      assignment.progress.filter((p) => p.isCompleted).map((p) => p.materialId),
    );
    const pendingMaterials = course.materials.filter((m) => !completedIds.has(m.id));
    if (pendingMaterials.length > 0) {
      return {
        ok: false,
        reason: "MATERIALS_REVIEW_REQUIRED",
        message: `Before retrying "${course.title}", you must re-open the required PDF and video materials in the Training Hub.`,
        gateInfo: {
          ...baseInfo,
          pendingMaterials,
        },
      };
    }
  }

  return { ok: true };
}

/**
 * Resolves a token to an attempt, creating the attempt on first open.
 *
 * Every refusal carries a distinct reason, unlike password reset. The
 * difference is who is asking: a reset link is probed by strangers, whereas
 * whoever holds this already has a valid link for a named person, and telling
 * them "this closed on Friday" saves a support conversation.
 */
export async function loadForTaking(token: string): Promise<TakingOutcome> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      employeeId: true,
      inviteeName: true,
      isPublic: true,
      expiresAt: true,
      revokedAt: true,
      openedAt: true,
      assessment: {
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          publicLinkNameMode: true,
          publicLinkEmailMode: true,
          secondsPerQuestion: true,
          oneQuestionAtATime: true,
          shuffleQuestions: true,
          shuffleOptions: true,
          drawCount: true,
          enforceAppSwitchLimit: true,
          blockCopySelect: true,
          sections: {
            orderBy: { order: "asc" },
            select: {
              id: true,
              title: true,
              description: true,
              questions: {
                orderBy: { order: "asc" },
                select: {
                  id: true,
                  kind: true,
                  text: true,
                  points: true,
                  required: true,
                  options: {
                    orderBy: { order: "asc" },
                    // id and text only. Never add correctness here.
                    select: { id: true, text: true },
                  },
                },
              },
            },
          },
        },
      },
      response: {
        select: {
          id: true,
          submittedAt: true,
          declaredName: true,
          questionOrder: true,
          optionOrders: true,
          currentQuestionIndex: true,
          currentQuestionStartedAt: true,
          integrityEvents: true,
          answers: { select: { questionId: true, selectedOptionIds: true, text: true } },
        },
      },
    },
  });

  if (!invitation) return { ok: false, reason: "UNKNOWN", message: "This link is not valid." };
  if (invitation.revokedAt) {
    return { ok: false, reason: "REVOKED", message: "This link has been withdrawn." };
  }
  if (invitation.response?.submittedAt) {
    // If this was a failed Training Course quiz and the employee is now gated
    // (locked after 3 fails, in 24h cooldown, or must re-open PDF/video), show
    // the exact retry gate instead of a generic "Already completed" message.
    if (invitation.employeeId) {
      const gate = await checkTrainingQuizGate(invitation.employeeId, invitation.assessment.id);
      if (!gate.ok) {
        return gate;
      }
    }
    return {
      ok: false,
      reason: "ALREADY_SUBMITTED",
      message: "This has already been completed. Thank you.",
    };
  }
  if (invitation.expiresAt && invitation.expiresAt <= new Date()) {
    return { ok: false, reason: "EXPIRED", message: "This link has expired." };
  }
  if (invitation.assessment.status !== "PUBLISHED") {
    return { ok: false, reason: "CLOSED", message: "This is no longer open." };
  }

  // Enforce Training Course retry gates (3-attempt lock, 24h cooldown, PDF/video re-review)
  // before allowing a fresh attempt to begin.
  const hasStartedAnswering =
    Boolean(invitation.response?.answers.length) ||
    (invitation.response?.currentQuestionIndex ?? 0) > 0;
  if (invitation.employeeId && !hasStartedAnswering) {
    const gate = await checkTrainingQuizGate(invitation.employeeId, invitation.assessment.id);
    if (!gate.ok) {
      return gate;
    }
  }

  // Flatten all questions across sections for snapshot/shuffling.
  const allFlatQuestions = invitation.assessment.sections.flatMap((section) =>
    section.questions.map((question) => ({
      ...question,
      sectionId: section.id,
      sectionTitle: section.title,
      optionIds: question.options.map((o) => o.id),
    })),
  );

  const assessment = invitation.assessment;
  const usesExamSnapshot =
    assessment.shuffleQuestions ||
    assessment.shuffleOptions ||
    (assessment.drawCount !== null && assessment.drawCount > 0) ||
    assessment.oneQuestionAtATime ||
    assessment.secondsPerQuestion !== null;

  const existingResponse = invitation.response;
  let response = existingResponse;

  if (!response) {
    const snapshot = usesExamSnapshot
      ? buildAttemptSnapshot(allFlatQuestions, {
          shuffleQuestions: assessment.shuffleQuestions,
          shuffleOptions: assessment.shuffleOptions,
          drawCount: assessment.drawCount,
        })
      : null;

    response = await prisma.assessmentResponse.create({
      data: {
        invitationId: invitation.id,
        ...(snapshot
          ? {
              questionOrder: snapshot.questionOrder as Prisma.InputJsonValue,
              optionOrders: snapshot.optionOrders as Prisma.InputJsonValue,
              currentQuestionStartedAt: assessment.secondsPerQuestion ? new Date() : null,
            }
          : {}),
      },
      select: {
        id: true,
        submittedAt: true,
        declaredName: true,
        questionOrder: true,
        optionOrders: true,
        currentQuestionIndex: true,
        currentQuestionStartedAt: true,
        integrityEvents: true,
        answers: { select: { questionId: true, selectedOptionIds: true, text: true } },
      },
    });
  } else if (usesExamSnapshot && !parseQuestionOrder(response.questionOrder)) {
    // Response row may have been pre-created by the mobile API; snapshot now on first open.
    const snapshot = buildAttemptSnapshot(allFlatQuestions, {
      shuffleQuestions: assessment.shuffleQuestions,
      shuffleOptions: assessment.shuffleOptions,
      drawCount: assessment.drawCount,
    });
    const startedAt =
      assessment.secondsPerQuestion && !response.currentQuestionStartedAt
        ? new Date()
        : response.currentQuestionStartedAt;
    response = await prisma.assessmentResponse.update({
      where: { id: response.id },
      data: {
        questionOrder: snapshot.questionOrder as Prisma.InputJsonValue,
        optionOrders: snapshot.optionOrders as Prisma.InputJsonValue,
        currentQuestionStartedAt: startedAt,
      },
      select: {
        id: true,
        submittedAt: true,
        declaredName: true,
        questionOrder: true,
        optionOrders: true,
        currentQuestionIndex: true,
        currentQuestionStartedAt: true,
        integrityEvents: true,
        answers: { select: { questionId: true, selectedOptionIds: true, text: true } },
      },
    });
  } else if (assessment.secondsPerQuestion && !response.currentQuestionStartedAt && response.declaredName !== null) {
    // Start the per-question timer once identity is declared.
    response = await prisma.assessmentResponse.update({
      where: { id: response.id },
      data: { currentQuestionStartedAt: new Date() },
      select: {
        id: true,
        submittedAt: true,
        declaredName: true,
        questionOrder: true,
        optionOrders: true,
        currentQuestionIndex: true,
        currentQuestionStartedAt: true,
        integrityEvents: true,
        answers: { select: { questionId: true, selectedOptionIds: true, text: true } },
      },
    });
  }

  if (!invitation.openedAt) {
    await prisma.assessmentInvitation.update({
      where: { id: invitation.id },
      data: { openedAt: new Date() },
    });
  }

  const identity = invitation.isPublic
    ? { nameMode: assessment.publicLinkNameMode, emailMode: assessment.publicLinkEmailMode }
    : PERSONAL_IDENTITY_MODES;

  let declaredName = response.declaredName;
  if (declaredName === null && identity.nameMode === "HIDDEN" && identity.emailMode === "HIDDEN") {
    await prisma.assessmentResponse.update({
      where: { id: response.id },
      data: {
        declaredName: "",
        declaredEmail: "",
        ...(assessment.secondsPerQuestion && !response.currentQuestionStartedAt
          ? { currentQuestionStartedAt: new Date() }
          : {}),
      },
    });
    declaredName = "";
  }

  const saved = new Map(response.answers.map((a) => [a.questionId, a]));
  const questionOrder = parseQuestionOrder(response.questionOrder);
  const optionOrders = parseOptionOrders(response.optionOrders);
  const integrityEvents = parseIntegrityEvents(response.integrityEvents);
  const appSwitchCount = integrityEvents.filter((e) => e.type === "APP_SWITCH").length;

  const effectiveOneAtATime = assessment.oneQuestionAtATime || assessment.secondsPerQuestion !== null;

  let sections: TakingSection[];
  let totalQuestions: number;

  if (questionOrder && (effectiveOneAtATime || assessment.shuffleQuestions || (assessment.drawCount !== null && assessment.drawCount > 0))) {
    const questionMap = new Map(allFlatQuestions.map((q) => [q.id, q]));
    const orderedQuestions: TakingQuestion[] = [];
    for (const qId of questionOrder) {
      const q = questionMap.get(qId);
      if (!q) continue;
      orderedQuestions.push({
        id: q.id,
        sectionTitle: q.sectionTitle,
        kind: q.kind,
        text: q.text,
        points: q.points,
        required: q.required,
        options: applyOptionOrder(q.options, optionOrders[q.id]),
        selectedOptionIds: saved.get(q.id)?.selectedOptionIds ?? [],
        text_answer: saved.get(q.id)?.text ?? null,
      });
    }
    totalQuestions = orderedQuestions.length;
    sections = [
      {
        id: "exam-questions",
        title: assessment.title,
        description: null,
        questions: orderedQuestions,
      },
    ];
  } else {
    sections = assessment.sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      questions: section.questions.map((question) => ({
        id: question.id,
        sectionTitle: section.title,
        kind: question.kind,
        text: question.text,
        points: question.points,
        required: question.required,
        options: applyOptionOrder(question.options, optionOrders[question.id]),
        selectedOptionIds: saved.get(question.id)?.selectedOptionIds ?? [],
        text_answer: saved.get(question.id)?.text ?? null,
      })),
    }));
    totalQuestions = sections.reduce((sum, s) => sum + s.questions.length, 0);
  }

  return {
    ok: true,
    view: {
      invitationId: invitation.id,
      responseId: response.id,
      assessmentTitle: assessment.title,
      assessmentDescription: assessment.description,
      isPublic: invitation.isPublic,
      inviteeName: invitation.inviteeName,
      declaredName,
      identity,
      examConfig: {
        secondsPerQuestion: assessment.secondsPerQuestion,
        oneQuestionAtATime: effectiveOneAtATime,
        enforceAppSwitchLimit: assessment.enforceAppSwitchLimit,
        blockCopySelect: assessment.blockCopySelect,
        currentQuestionIndex: Math.min(response.currentQuestionIndex, Math.max(0, totalQuestions - 1)),
        currentQuestionStartedAt: response.currentQuestionStartedAt?.toISOString() ?? null,
        appSwitchCount,
        totalQuestions,
      },
      sections,
    },
  };
}

/**
 * Records who the taker says they are.
 *
 * The token already decided that, so this is a declaration rather than an
 * identification. It is compared and the outcome recorded either way: a link
 * can be forwarded, and refusing a misspelt name would throw away a real
 * submission. HR decides what a mismatch means; the system only notices.
 */
export async function declareIdentity(
  token: string,
  raw: { name: unknown; email: unknown },
): Promise<{ ok: boolean; mismatch: boolean; error?: string }> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      inviteeName: true,
      inviteeEmail: true,
      isPublic: true,
      assessment: { select: { publicLinkNameMode: true, publicLinkEmailMode: true } },
      response: { select: { id: true, submittedAt: true } },
    },
  });
  if (!invitation?.response || invitation.response.submittedAt) {
    return { ok: false, mismatch: false };
  }

  const identity = invitation.isPublic
    ? { nameMode: invitation.assessment.publicLinkNameMode, emailMode: invitation.assessment.publicLinkEmailMode }
    : PERSONAL_IDENTITY_MODES;

  const parsed = publicDeclarationSchema(identity.nameMode, identity.emailMode).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, mismatch: false, error: parsed.error.issues[0]?.message ?? "Check what you entered." };
  }
  const { name, email } = parsed.data;

  // A public attempt has nothing real to compare against — `inviteeName` is
  // just the "Public respondent" placeholder — so there is no mismatch
  // concept for it, only whatever was (optionally) given.
  const mismatch = invitation.isPublic
    ? false
    : !namesLookLikeTheSamePerson(name, invitation.inviteeName) ||
      (email !== "" && invitation.inviteeEmail !== null && email !== invitation.inviteeEmail);

  await prisma.assessmentResponse.update({
    where: { id: invitation.response.id },
    data: {
      declaredName: name,
      declaredEmail: email || null,
      identityMismatch: mismatch,
      currentQuestionStartedAt: new Date(),
    },
  });

  // A real name volunteered on a public attempt is worth keeping on the
  // invitation itself, so HR's invitation list shows something better than
  // the placeholder once somebody actually gives one.
  if (invitation.isPublic && name) {
    await prisma.assessmentInvitation.update({ where: { id: invitation.id }, data: { inviteeName: name } });
  }

  if (mismatch) {
    log.warn("identity declaration did not match the invitation", {
      invitationId: invitation.id,
    });
  }
  return { ok: true, mismatch };
}

/**
 * Compares loosely, on purpose.
 *
 * "ama mensah" and "Ama  Mensah" are the same person; a strict comparison
 * would flag half the submissions and teach HR to ignore the flag, which is
 * worse than not having one.
 */
function namesLookLikeTheSamePerson(a: string, b: string): boolean {
  const normalise = (value: string) =>
    value.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).filter(Boolean).sort().join(" ");
  return normalise(a) === normalise(b);
}

/**
 * Saves one answer.
 *
 * Per answer rather than all at submission: this is taken on a phone, often on
 * a slow connection, and one lost request should cost one answer rather than
 * the whole attempt.
 */
/** Grace window (ms) added to server-side per-question timer to tolerate mobile network jitter. */
const QUESTION_TIMER_GRACE_MS = 5_000;

export async function saveAnswer(
  token: string,
  input: { questionId: string; selectedOptionIds?: string[]; text?: string | null },
): Promise<{ ok: boolean; reason?: "EXPIRED_QUESTION" | "LOCKED_QUESTION" }> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      assessment: {
        select: {
          id: true,
          status: true,
          secondsPerQuestion: true,
          oneQuestionAtATime: true,
        },
      },
      response: {
        select: {
          id: true,
          submittedAt: true,
          questionOrder: true,
          currentQuestionIndex: true,
          currentQuestionStartedAt: true,
        },
      },
    },
  });

  if (
    !invitation?.response ||
    invitation.response.submittedAt ||
    invitation.revokedAt ||
    (invitation.expiresAt && invitation.expiresAt <= new Date()) ||
    invitation.assessment.status !== "PUBLISHED"
  ) {
    return { ok: false };
  }

  // Enforce one-question-at-a-time & per-question timer on the server so
  // refreshing or replaying requests cannot alter past questions or bypass time.
  const effectiveOneAtATime =
    invitation.assessment.oneQuestionAtATime || invitation.assessment.secondsPerQuestion !== null;
  if (effectiveOneAtATime) {
    const order = parseQuestionOrder(invitation.response.questionOrder);
    if (order) {
      const expectedId = order[invitation.response.currentQuestionIndex];
      if (expectedId && expectedId !== input.questionId) {
        return { ok: false, reason: "LOCKED_QUESTION" };
      }
    }
    if (
      invitation.assessment.secondsPerQuestion !== null &&
      invitation.response.currentQuestionStartedAt
    ) {
      const elapsedMs = Date.now() - invitation.response.currentQuestionStartedAt.getTime();
      const allowedMs = invitation.assessment.secondsPerQuestion * 1000 + QUESTION_TIMER_GRACE_MS;
      if (elapsedMs > allowedMs) {
        return { ok: false, reason: "EXPIRED_QUESTION" };
      }
    }
  }

  // The question must belong to THIS assessment. Without the check, a crafted
  // request could attach answers from another assessment to this attempt.
  const question = await prisma.assessmentQuestion.findFirst({
    where: { id: input.questionId, section: { assessmentId: invitation.assessment.id } },
    select: { id: true, kind: true, options: { select: { id: true } } },
  });
  if (!question) return { ok: false };

  const validOptionIds = new Set(question.options.map((o) => o.id));
  let selected = (input.selectedOptionIds ?? []).filter((id) => validOptionIds.has(id));

  // A single-choice question with several selections is a client fault; keep
  // the first rather than storing something the scorer will mark wrong for a
  // reason the taker cannot see.
  if (question.kind === AssessmentQuestionKind.SINGLE_CHOICE && selected.length > 1) {
    selected = selected.slice(0, 1);
  }
  if (question.kind === AssessmentQuestionKind.FREE_TEXT) selected = [];

  const text =
    question.kind === AssessmentQuestionKind.FREE_TEXT
      ? (input.text ?? "").slice(0, MAX_FREE_TEXT_LENGTH)
      : null;

  await prisma.assessmentAnswer.upsert({
    where: { responseId_questionId: { responseId: invitation.response.id, questionId: question.id } },
    create: {
      responseId: invitation.response.id,
      questionId: question.id,
      selectedOptionIds: selected,
      text,
    },
    update: { selectedOptionIds: selected, text },
  });

  return { ok: true };
}

/**
 * Advances `currentQuestionIndex` monotonically forward in one-question-at-a-time
 * mode and resets `currentQuestionStartedAt` on the server.
 */
export async function advanceQuestion(
  token: string,
  fromIndex: number,
): Promise<{
  ok: boolean;
  currentQuestionIndex?: number;
  currentQuestionStartedAt?: string;
  reachedEnd?: boolean;
}> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      revokedAt: true,
      expiresAt: true,
      assessment: { select: { status: true } },
      response: {
        select: {
          id: true,
          submittedAt: true,
          questionOrder: true,
          currentQuestionIndex: true,
          currentQuestionStartedAt: true,
        },
      },
    },
  });

  if (
    !invitation?.response ||
    invitation.response.submittedAt ||
    invitation.revokedAt ||
    (invitation.expiresAt && invitation.expiresAt <= new Date()) ||
    invitation.assessment.status !== "PUBLISHED"
  ) {
    return { ok: false };
  }

  const order = parseQuestionOrder(invitation.response.questionOrder);
  const total = order?.length ?? 0;

  // Idempotent: if already advanced past fromIndex, return current server state.
  if (invitation.response.currentQuestionIndex > fromIndex) {
    return {
      ok: true,
      currentQuestionIndex: invitation.response.currentQuestionIndex,
      currentQuestionStartedAt:
        invitation.response.currentQuestionStartedAt?.toISOString() ?? new Date().toISOString(),
      reachedEnd: total > 0 && invitation.response.currentQuestionIndex >= total,
    };
  }

  const nextIndex = fromIndex + 1;
  const now = new Date();
  const reachedEnd = total > 0 && nextIndex >= total;

  await prisma.assessmentResponse.update({
    where: { id: invitation.response.id },
    data: {
      currentQuestionIndex: reachedEnd ? Math.max(0, total - 1) : nextIndex,
      currentQuestionStartedAt: now,
    },
  });

  return {
    ok: true,
    currentQuestionIndex: reachedEnd ? Math.max(0, total - 1) : nextIndex,
    currentQuestionStartedAt: now.toISOString(),
    reachedEnd,
  };
}

/**
 * Logs an anti-cheat integrity event (app/tab switch or screenshot detection).
 * If `enforceAppSwitchLimit` is enabled and this is the 2nd+ app switch,
 * automatically finalises and submits the attempt.
 */
export async function recordIntegrityEvent(
  token: string,
  event: IntegrityEvent,
): Promise<{ ok: boolean; appSwitchCount: number; autoSubmitted: boolean }> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      assessment: { select: { enforceAppSwitchLimit: true } },
      response: { select: { id: true, submittedAt: true, integrityEvents: true } },
    },
  });

  if (!invitation?.response || invitation.response.submittedAt) {
    return { ok: false, appSwitchCount: 0, autoSubmitted: false };
  }

  const existing = parseIntegrityEvents(invitation.response.integrityEvents);

  // Deduplicate simultaneous WebView visibilitychange + native AppState reports
  // for the same switch (within 2.5 seconds of the previous APP_SWITCH leftAt).
  if (event.type === "APP_SWITCH") {
    const newLeftMs = Date.parse(event.leftAt);
    const lastSwitch = [...existing].reverse().find((e) => e.type === "APP_SWITCH");
    if (lastSwitch && !Number.isNaN(newLeftMs)) {
      const lastLeftMs = Date.parse(lastSwitch.leftAt);
      if (!Number.isNaN(lastLeftMs) && Math.abs(newLeftMs - lastLeftMs) < 2500) {
        const appSwitchCount = existing.filter((e) => e.type === "APP_SWITCH").length;
        return { ok: true, appSwitchCount, autoSubmitted: false };
      }
    }
  }

  const capped = existing.length >= 50 ? existing : [...existing, event];

  await prisma.assessmentResponse.update({
    where: { id: invitation.response.id },
    data: { integrityEvents: capped as unknown as Prisma.InputJsonValue },
  });

  const appSwitchCount = capped.filter((e) => e.type === "APP_SWITCH").length;

  if (
    event.type === "APP_SWITCH" &&
    invitation.assessment.enforceAppSwitchLimit &&
    appSwitchCount >= 2
  ) {
    await submitResponse(token, { force: true, autoSubmitReason: "APP_SWITCH_LIMIT" });
    return { ok: true, appSwitchCount, autoSubmitted: true };
  }

  return { ok: true, appSwitchCount, autoSubmitted: false };
}

export type SubmitOutcome =
  | { ok: true; showScore: boolean; scoredPoints: number; maxPoints: number; percent: number | null }
  | { ok: false; reason: TakingFailure | "INCOMPLETE"; message: string; unanswered?: string[] };

/**
 * Finalises an attempt and scores it.
 *
 * The score is computed here and STORED. Recomputing it later against an
 * assessment whose text has since been corrected would silently restate
 * somebody's result, and a result that changes on its own is not a result.
 */
export type SubmitResponseOptions = {
  force?: boolean;
  autoSubmitReason?: string;
};

export async function submitResponse(
  token: string,
  options?: SubmitResponseOptions,
): Promise<SubmitOutcome> {
  const invitation = await prisma.assessmentInvitation.findUnique({
    where: { tokenHash: hashInvitationToken(token) },
    select: {
      id: true,
      employeeId: true,
      assessmentId: true,
      expiresAt: true,
      revokedAt: true,
      inviteeName: true,
      assessment: {
        select: {
          id: true,
          status: true,
          showScoreToTaker: true,
          secondsPerQuestion: true,
          oneQuestionAtATime: true,
          sections: {
            select: {
              questions: {
                select: {
                  id: true,
                  kind: true,
                  points: true,
                  required: true,
                  // Correctness IS selected here, and that is safe: nothing in
                  // this function is returned to the browser except the totals.
                  options: { select: { id: true, isCorrect: true } },
                },
              },
            },
          },
        },
      },
      response: {
        select: {
          id: true,
          submittedAt: true,
          declaredPhone: true,
          questionOrder: true,
          answers: { select: { questionId: true, selectedOptionIds: true, text: true } },
        },
      },
    },
  });

  if (!invitation?.response) {
    return { ok: false, reason: "UNKNOWN", message: "This link is not valid." };
  }
  if (invitation.response.submittedAt) {
    return { ok: false, reason: "ALREADY_SUBMITTED", message: "This was already submitted." };
  }
  if (invitation.revokedAt) {
    return { ok: false, reason: "REVOKED", message: "This link has been withdrawn." };
  }
  if (invitation.expiresAt && invitation.expiresAt <= new Date()) {
    return { ok: false, reason: "EXPIRED", message: "This link has expired." };
  }
  if (invitation.assessment.status !== "PUBLISHED") {
    return { ok: false, reason: "CLOSED", message: "This is no longer open." };
  }

  const allQuestions: (ScorableQuestion & { required: boolean })[] =
    invitation.assessment.sections.flatMap((section) =>
      section.questions.map((question) => ({
        id: question.id,
        kind: question.kind,
        points: question.points,
        required: question.required,
        options: question.options,
      })),
    );

  // If this attempt drew a subset of questions from a larger bank, score strictly
  // against the drawn questions so maxPoints reflects only what was presented.
  const drawnIds = parseQuestionOrder(invitation.response.questionOrder);
  const questions = drawnIds
    ? drawnIds
        .map((id) => allQuestions.find((q) => q.id === id))
        .filter((q): q is ScorableQuestion & { required: boolean } => Boolean(q))
    : allQuestions;

  const answers = invitation.response.answers.map((a) => ({
    questionId: a.questionId,
    selectedOptionIds: a.selectedOptionIds,
    text: a.text,
  }));

  const allowUnanswered =
    Boolean(options?.force) ||
    invitation.assessment.secondsPerQuestion !== null ||
    invitation.assessment.oneQuestionAtATime;

  if (!allowUnanswered) {
    const missing = unansweredRequired(questions, answers);
    if (missing.length > 0) {
      return {
        ok: false,
        reason: "INCOMPLETE",
        message:
          missing.length === 1
            ? "One question still needs an answer."
            : `${missing.length} questions still need an answer.`,
        unanswered: missing,
      };
    }
  }

  const score = scoreResponse(questions, answers);
  const byQuestion = new Map(score.perQuestion.map((r) => [r.questionId, r]));
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // Guarded on submittedAt so two submissions racing cannot both score.
    const claimed = await tx.assessmentResponse.updateMany({
      where: { id: invitation.response!.id, submittedAt: null },
      data: {
        submittedAt: now,
        scoredPoints: score.scoredPoints,
        maxPoints: score.maxPoints,
        autoSubmitReason: options?.autoSubmitReason ?? null,
      },
    });
    if (claimed.count === 0) throw new AlreadySubmitted();

    // Points are snapshotted per answer, so a result reads the same in a year
    // even if a question's wording is corrected afterwards.
    for (const answer of invitation.response!.answers) {
      const result = byQuestion.get(answer.questionId);
      if (!result) continue;
      await tx.assessmentAnswer.update({
        where: {
          responseId_questionId: {
            responseId: invitation.response!.id,
            questionId: answer.questionId,
          },
        },
        data: { awardedPoints: result.awardedPoints, possiblePoints: result.possiblePoints },
      });
    }

    await enqueue(
      ASSESSMENT_NOTIFY_HR,
      { responseId: invitation.response!.id },
      {},
      tx,
    );

    // If this assessment is attached to a Training Course, update employee's TrainingAssignment
    let targetEmployeeId = invitation.employeeId ?? null;
    if (!targetEmployeeId && invitation.response?.declaredPhone) {
      const p = invitation.response.declaredPhone.replace(/\D/g, "");
      const possiblePhones = [
        invitation.response.declaredPhone,
        p,
        p.startsWith("233") ? "0" + p.slice(3) : p,
        p.startsWith("0") ? "233" + p.slice(1) : p,
      ];
      const match = await tx.employee.findFirst({
        where: { phone: { in: possiblePhones } },
        select: { id: true },
      });
      if (match) targetEmployeeId = match.id;
    }

    if (targetEmployeeId) {
      const course = await tx.trainingCourse.findFirst({
        where: { quizAssessmentId: invitation.assessmentId },
        include: { materials: { select: { id: true, type: true } } },
      });

      if (course) {
        const assignment = await tx.trainingAssignment.findUnique({
          where: {
            courseId_employeeId: {
              courseId: course.id,
              employeeId: targetEmployeeId,
            },
          },
          include: {
            progress: true,
          },
        });

        if (assignment) {
          const percent = score.percent !== null ? Math.round(score.percent) : 0;
          const passThreshold = course.passScorePercent ?? 80;
          const passed = percent >= passThreshold;

          const completedMaterialCount = assignment.progress.filter((p) => p.isCompleted).length;
          const allMaterialsDone =
            course.materials.length === 0 ||
            completedMaterialCount >= course.materials.length;

          const isNowCompleted = allMaterialsDone && passed;

          if (passed) {
            await tx.trainingAssignment.update({
              where: { id: assignment.id },
              data: {
                quizScore: percent,
                quizPassed: true,
                quizLockedAt: null,
                nextQuizAllowedAt: null,
                ...(isNowCompleted
                  ? {
                      status: "COMPLETED",
                      completedAt: assignment.completedAt ?? now,
                    }
                  : assignment.status === "NOT_STARTED"
                  ? { status: "IN_PROGRESS", startedAt: assignment.startedAt ?? now }
                  : {}),
              },
            });
          } else {
            const nextAttemptsCount = assignment.quizAttemptsCount + 1;
            const shouldLock =
              course.maxQuizAttempts > 0 && nextAttemptsCount >= course.maxQuizAttempts;
            const nextAllowedAt =
              !shouldLock && course.quizCooldownHours > 0
                ? new Date(now.getTime() + course.quizCooldownHours * 60 * 60 * 1000)
                : null;

            await tx.trainingAssignment.update({
              where: { id: assignment.id },
              data: {
                quizScore: percent,
                quizPassed: false,
                quizAttemptsCount: nextAttemptsCount,
                lastQuizFailedAt: now,
                nextQuizAllowedAt: nextAllowedAt,
                quizLockedAt: shouldLock ? now : null,
                ...(assignment.status === "NOT_STARTED"
                  ? { status: "IN_PROGRESS", startedAt: assignment.startedAt ?? now }
                  : {}),
              },
            });

            // Require re-opening PDF and video materials before retrying after any fail.
            if (course.requireMaterialsReviewOnFail) {
              const reviewMaterialIds = course.materials
                .filter(
                  (m) =>
                    m.type === TrainingMaterialType.PDF || m.type === TrainingMaterialType.VIDEO,
                )
                .map((m) => m.id);
              if (reviewMaterialIds.length > 0) {
                await tx.trainingProgress.updateMany({
                  where: {
                    assignmentId: assignment.id,
                    materialId: { in: reviewMaterialIds },
                  },
                  data: {
                    isCompleted: false,
                    completedAt: null,
                  },
                });
              }
            }
          }
        }
      }
    }
  }).catch((error) => {
    if (error instanceof AlreadySubmitted) return;
    throw error;
  });

  await recordAuditBestEffort({
    actor: { userId: null, email: null, role: null },
    action: "assessment.submitted",
    entityType: "AssessmentResponse",
    entityId: invitation.response.id,
    metadata: {
      invitationId: invitation.id,
      assessmentId: invitation.assessment.id,
      scoredPoints: score.scoredPoints,
      maxPoints: score.maxPoints,
      ...(options?.autoSubmitReason ? { autoSubmitReason: options.autoSubmitReason } : {}),
    },
  });

  log.info("assessment submitted", {
    invitationId: invitation.id,
    scoredPoints: score.scoredPoints,
    maxPoints: score.maxPoints,
  });

  return {
    ok: true,
    // The taker sees a number only if the assessment says so. Everything else
    // returned here is for the thank-you screen's wording.
    showScore: invitation.assessment.showScoreToTaker,
    scoredPoints: score.scoredPoints,
    maxPoints: score.maxPoints,
    percent: score.percent,
  };
}

class AlreadySubmitted extends Error {
  override readonly name = "AlreadySubmitted";
}
