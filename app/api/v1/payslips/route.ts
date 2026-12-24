import { NextResponse, type NextRequest } from "next/server";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { isPayslipsEnabled } from "@/lib/platform/features";

export interface MobilePayslipItem {
  id: string;
  periodLabel: string;
  payDate: string | null;
  currency: string;
  grossPay: number;
  deductions: number;
  netPay: number;
  status: "PAID" | "READY" | "DRAFT";
  pdfUrl: string | null;
}

/**
 * GET /api/v1/payslips
 * Self-service employee payslips endpoint (gated behind FEATURE_PAYSLIPS_ENABLED).
 * Once Odoo payroll integration is wired up, replace the empty list below with
 * the Odoo HR payslip lookup for `verification.payload.employeeId` — no mobile
 * app update will be required.
 */
export async function GET(request: NextRequest) {
  if (!(await isPayslipsEnabled())) {
    return NextResponse.json(
      {
        ok: false,
        error: "FEATURE_DISABLED",
        message: "Payslips self-service is not enabled yet.",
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

  const payslips: MobilePayslipItem[] = [];

  return NextResponse.json({
    ok: true,
    payslips,
  });
}
