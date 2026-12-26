import { NextResponse } from "next/server";
import { prisma } from "@/lib/platform/prisma";
import { requireAuth, can } from "@/lib/modules/identity/server";

/**
 * Generates the next sequential global employee code with the `EMP` prefix
 * (e.g. EMP0001, EMP0042) so codes remain consistent across branch transfers.
 */
async function computeNextEmployeeCode(): Promise<string> {
  const existing = await prisma.employee.findMany({
    where: { employeeCode: { startsWith: "EMP" } },
    select: { employeeCode: true },
  });

  let maxNum = 0;
  for (const row of existing) {
    const match = /^EMP(\d+)$/i.exec(row.employeeCode.trim());
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  return `EMP${String(maxNum + 1).padStart(4, "0")}`;
}

export async function GET() {
  const actor = await requireAuth();
  if (!can(actor, "employee:read")) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const nextCode = await computeNextEmployeeCode();
  return NextResponse.json({ ok: true, employeeCode: nextCode });
}
