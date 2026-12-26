import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { isSelfServiceProfileEnabled } from "@/lib/platform/features";
import { normalizePhoneNumber } from "@/lib/platform/sms";
import { resolveStorageUrl } from "@/lib/platform/r2";

const profileRequestSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(200)
    .or(z.literal(""))
    .optional(),
  phone: z.string().trim().min(7, "Please enter a valid phone number.").max(30).optional(),
  avatarUrl: z.string().trim().max(1000).optional(),
  bankName: z.string().trim().max(120).optional(),
  bankBranch: z.string().trim().max(120).optional(),
  bankAccountName: z.string().trim().max(120).optional(),
  bankAccountNumber: z.string().trim().max(60).optional(),
  employeeNote: z.string().trim().max(400).optional(),
});

async function authenticateMobile(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  return verifyActiveDeviceSession(bearerToken);
}

/**
 * GET /api/v1/profile
 * Returns the employee's current profile (including photo & bank details) and
 * their latest pending/recent HR profile update request.
 */
export async function GET(request: NextRequest) {
  const verification = await authenticateMobile(request);
  if (!verification.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: verification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
        message: verification.message,
      },
      { status: 401 },
    );
  }

  const employeeId = verification.payload.employeeId;
  const [employee, pendingRequest, latestReviewed] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        jobTitle: true,
        avatarUrl: true,
        bankName: true,
        bankBranch: true,
        bankAccountName: true,
        bankAccountNumber: true,
      },
    }),
    prisma.employeeProfileUpdateRequest.findFirst({
      where: { employeeId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.employeeProfileUpdateRequest.findFirst({
      where: { employeeId, status: { in: ["APPROVED", "REJECTED"] } },
      orderBy: { reviewedAt: "desc" },
    }),
  ]);

  if (!employee) {
    return NextResponse.json({ ok: false, message: "Employee not found." }, { status: 404 });
  }

  const [resolvedAvatarUrl, resolvedPendingAvatarUrl] = await Promise.all([
    employee.avatarUrl ? resolveStorageUrl(employee.avatarUrl) : Promise.resolve(null),
    pendingRequest?.requestedAvatarUrl
      ? resolveStorageUrl(pendingRequest.requestedAvatarUrl)
      : Promise.resolve(null),
  ]);

  return NextResponse.json({
    ok: true,
    profile: {
      ...employee,
      avatarUrl: resolvedAvatarUrl,
      name: `${employee.firstName} ${employee.lastName}`.trim(),
    },
    pendingRequest: pendingRequest
      ? {
          ...pendingRequest,
          requestedAvatarUrl: resolvedPendingAvatarUrl,
        }
      : null,
    latestReviewed,
  });
}

async function handleSubmitUpdate(request: NextRequest) {
  if (!(await isSelfServiceProfileEnabled())) {
    return NextResponse.json(
      {
        ok: false,
        error: "FEATURE_DISABLED",
        message: "Self-service profile updates are not enabled yet.",
      },
      { status: 404 },
    );
  }

  const verification = await authenticateMobile(request);
  if (!verification.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: verification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
        message: verification.message,
      },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "INVALID_JSON", message: "Malformed JSON payload." },
      { status: 400 },
    );
  }

  const parsed = profileRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Please check the fields you entered.",
      },
      { status: 400 },
    );
  }

  const employeeId = verification.payload.employeeId;
  const current = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      avatarUrl: true,
      bankName: true,
      bankBranch: true,
      bankAccountName: true,
      bankAccountNumber: true,
    },
  });

  if (!current) {
    return NextResponse.json({ ok: false, message: "Employee not found." }, { status: 404 });
  }

  const d = parsed.data;
  const normalizedPhone = d.phone ? normalizePhoneNumber(d.phone) : undefined;

  // Store only fields that actually differ from current values
  const diff = {
    requestedFirstName: d.firstName && d.firstName !== current.firstName ? d.firstName : null,
    requestedLastName: d.lastName && d.lastName !== current.lastName ? d.lastName : null,
    requestedEmail:
      d.email !== undefined && (d.email || null) !== (current.email || null)
        ? d.email || ""
        : null,
    requestedPhone:
      normalizedPhone && normalizedPhone !== (current.phone ? normalizePhoneNumber(current.phone) : "")
        ? normalizedPhone
        : null,
    requestedAvatarUrl:
      d.avatarUrl && d.avatarUrl !== (current.avatarUrl || "") ? d.avatarUrl : null,
    requestedBankName:
      d.bankName !== undefined && d.bankName !== (current.bankName || "") ? d.bankName : null,
    requestedBankBranch:
      d.bankBranch !== undefined && d.bankBranch !== (current.bankBranch || "")
        ? d.bankBranch
        : null,
    requestedBankAccountName:
      d.bankAccountName !== undefined && d.bankAccountName !== (current.bankAccountName || "")
        ? d.bankAccountName
        : null,
    requestedBankAccountNumber:
      d.bankAccountNumber !== undefined &&
      d.bankAccountNumber !== (current.bankAccountNumber || "")
        ? d.bankAccountNumber
        : null,
    employeeNote: d.employeeNote || null,
  };

  const hasAnyChange = Boolean(
    diff.requestedFirstName ||
      diff.requestedLastName ||
      diff.requestedEmail !== null ||
      diff.requestedPhone ||
      diff.requestedAvatarUrl ||
      diff.requestedBankName !== null ||
      diff.requestedBankBranch !== null ||
      diff.requestedBankAccountName !== null ||
      diff.requestedBankAccountNumber !== null,
  );

  if (!hasAnyChange) {
    return NextResponse.json(
      { ok: false, error: "NO_CHANGES", message: "No changes were made to your profile." },
      { status: 400 },
    );
  }

  // Update existing pending request if one is already open, else create new
  const existingPending = await prisma.employeeProfileUpdateRequest.findFirst({
    where: { employeeId, status: "PENDING" },
    select: { id: true },
  });

  const saved = existingPending
    ? await prisma.employeeProfileUpdateRequest.update({
        where: { id: existingPending.id },
        data: diff,
      })
    : await prisma.employeeProfileUpdateRequest.create({
        data: {
          employeeId,
          status: "PENDING",
          ...diff,
        },
      });

  return NextResponse.json({
    ok: true,
    pendingApproval: true,
    request: saved,
    message: "Your profile update has been sent to HR for review.",
  });
}

export async function POST(request: NextRequest) {
  return handleSubmitUpdate(request);
}

export async function PATCH(request: NextRequest) {
  return handleSubmitUpdate(request);
}
