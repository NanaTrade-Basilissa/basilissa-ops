import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/platform/prisma";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { isSelfServiceProfileEnabled } from "@/lib/platform/features";
import { updateOdooEmployee } from "@/lib/modules/odoo/client";
import { scoped } from "@/lib/platform/logger";

const log = scoped("mobile-self-service-profile");

const updateProfileSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Please enter a valid email address.")
    .max(200)
    .nullable()
    .optional(),
});

/**
 * PATCH /api/v1/profile
 * Feature-flagged employee self-service profile update (gated strictly behind
 * FEATURE_SELF_SERVICE_PROFILE_ENABLED, never tied to Odoo API availability).
 */
export async function PATCH(request: NextRequest) {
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

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const verification = await verifyActiveDeviceSession(bearerToken);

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

  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid profile data.",
      },
      { status: 400 },
    );
  }

  const employeeId = verification.payload.employeeId;
  const updated = await prisma.employee.update({
    where: { id: employeeId },
    data: {
      ...(parsed.data.email !== undefined ? { email: parsed.data.email || null } : {}),
    },
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
      jobTitle: true,
      odooEmployeeId: true,
    },
  });

  // Best-effort sync to Odoo when linked; never blocks the employee's update
  let odooSynced = false;
  const numericOdooId = updated.odooEmployeeId ? Number(updated.odooEmployeeId) : NaN;
  if (Number.isFinite(numericOdooId) && parsed.data.email !== undefined) {
    try {
      await updateOdooEmployee(numericOdooId, {
        work_email: updated.email ?? undefined,
      });
      odooSynced = true;
    } catch (odooErr) {
      log.warn("Best-effort Odoo profile sync failed after local save", {
        employeeId,
        odooErr,
      });
    }
  }

  return NextResponse.json({
    ok: true,
    odooSynced,
    employee: {
      id: updated.id,
      employeeCode: updated.employeeCode,
      name: `${updated.firstName} ${updated.lastName}`.trim(),
      phone: updated.phone,
      email: updated.email,
      jobTitle: updated.jobTitle,
    },
  });
}
