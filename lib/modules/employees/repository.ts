import "server-only";
import type { Prisma, EmploymentStatus } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import type { BranchScope } from "@/lib/modules/identity/authorization";
import { deviceNameFromLabel } from "@/lib/platform/push";
import { resolveStorageUrl } from "@/lib/platform/r2";

export type EmployeeListFilters = {
  branchId?: string;
  department?: string;
  status?: EmploymentStatus;
  /** Matched against name, employee code and email, case-insensitively. */
  search?: string;
  /** Mobile-app device binding: `bound` has an active one, `unbound` has none. */
  device?: "bound" | "unbound";
};

/**
 * Intersects the reader's scope with their filters, same reasoning as
 * `feedbackListWhere`: merging the two (rather than letting a filter replace
 * the scope) is what stops `?branchId=` from widening a branch manager's
 * query past the branches they actually hold.
 */
function employeeListWhere(scope: BranchScope, filters: EmployeeListFilters): Prisma.EmployeeWhereInput {
  const clauses: Prisma.EmployeeWhereInput[] = [];

  if (scope.kind === "branches") {
    clauses.push({ branchAssignments: { some: { branchId: { in: scope.branchIds } } } });
  }

  if (filters.branchId) {
    clauses.push({ branchAssignments: { some: { branchId: filters.branchId, validTo: null } } });
  }
  if (filters.department) {
    clauses.push({ department: filters.department });
  }
  if (filters.status) clauses.push({ status: filters.status });
  if (filters.device) {
    // Only MOBILE_APP identities count: a fingerprint enrolment is not a bound
    // phone. Revoked identities are history, not a binding.
    const activeMobileBinding: Prisma.EmployeeDeviceIdentityWhereInput = {
      providerType: "MOBILE_APP",
      revokedAt: null,
    };
    clauses.push(
      filters.device === "bound"
        ? { deviceIdentities: { some: activeMobileBinding } }
        : { deviceIdentities: { none: activeMobileBinding } },
    );
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim();
    const tokens = q.split(/\s+/).filter(Boolean);
    const digitsOnly = q.replace(/[\s()-]/g, "");
    const phoneOrClauses: Prisma.EmployeeWhereInput[] = [
      { phone: { contains: q, mode: "insensitive" } },
    ];
    // Handle local Ghana numbers (e.g. 024...) matching E.164 stored numbers (+23324...)
    if (/^0\d{6,9}$/.test(digitsOnly)) {
      phoneOrClauses.push({ phone: { contains: digitsOnly.slice(1), mode: "insensitive" } });
    }
    if (tokens.length > 1) {
      clauses.push({
        OR: [
          {
            AND: tokens.map((token) => ({
              OR: [
                { firstName: { contains: token, mode: "insensitive" } },
                { lastName: { contains: token, mode: "insensitive" } },
                { employeeCode: { contains: token, mode: "insensitive" } },
                { email: { contains: token, mode: "insensitive" } },
                { phone: { contains: token, mode: "insensitive" } },
              ],
            })),
          },
          ...phoneOrClauses,
        ],
      });
    } else {
      clauses.push({
        OR: [
          { firstName: { contains: q, mode: "insensitive" } },
          { lastName: { contains: q, mode: "insensitive" } },
          { employeeCode: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
          ...phoneOrClauses,
        ],
      });
    }
  }

  return clauses.length > 0 ? { AND: clauses } : {};
}

const EMPLOYEE_LIST_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  jobTitle: true,
  department: true,
  status: true,
  masterSource: true,
  deviceIdentities: {
    where: { providerType: "MOBILE_APP", revokedAt: null },
    select: { id: true },
    take: 1,
  },
  branchAssignments: {
    where: { validTo: null },
    select: { isPrimary: true, branch: { select: { id: true, name: true } } },
  },
} satisfies Prisma.EmployeeSelect;

/**
 * Employee reads, constrained by what the caller may see.
 *
 * Branch scoping is applied in the query rather than after it. Filtering a list
 * once it has been fetched is not authorisation — a manager could still reach
 * another branch's employee by its id.
 */
export async function listEmployees(
  scope: BranchScope,
  filters: EmployeeListFilters = {},
  pagination: { skip?: number; take?: number } = {},
) {
  if (scope.kind === "none") return [];

  return prisma.employee.findMany({
    where: employeeListWhere(scope, filters),
    orderBy: [{ status: "asc" }, { lastName: "asc" }],
    skip: pagination.skip,
    take: pagination.take,
    select: EMPLOYEE_LIST_SELECT,
  });
}

/** Total matching `listEmployees`' same scope and filters, for pagination. */
export async function countEmployees(scope: BranchScope, filters: EmployeeListFilters = {}): Promise<number> {
  if (scope.kind === "none") return 0;

  return prisma.employee.count({ where: employeeListWhere(scope, filters) });
}

/** One employee, or null when the caller may not see them. */
export async function getEmployee(employeeId: string, scope: BranchScope) {
  if (scope.kind === "none") return null;

  const employee = await prisma.employee.findFirst({
    where: {
      id: employeeId,
      ...(scope.kind === "branches"
        ? { branchAssignments: { some: { branchId: { in: scope.branchIds } } } }
        : {}),
    },
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      jobTitle: true,
      department: true,
      status: true,
      avatarUrl: true,
      lastMobileLoginAt: true,
      hireDate: true,
      terminationDate: true,
      masterSource: true,
      odooEmployeeId: true,
      branchAssignments: {
        orderBy: { validFrom: "desc" },
        select: {
          id: true,
          isPrimary: true,
          validFrom: true,
          validTo: true,
          branch: { select: { id: true, name: true } },
        },
      },
      deviceIdentities: {
        where: { revokedAt: null },
        orderBy: { enrolledAt: "desc" },
        select: {
          id: true,
          providerType: true,
          externalId: true,
          deviceId: true,
          label: true,
          enrolledAt: true,
        },
      },
    },
  });
  if (!employee) return null;

  // The stored label can hold a push token. Hand the page a display name only:
  // the page, and the browser it renders into, never see the token.
  const signedAvatarUrl = employee.avatarUrl
    ? await resolveStorageUrl(employee.avatarUrl)
    : null;

  return {
    ...employee,
    avatarUrl: signedAvatarUrl,
    deviceIdentities: employee.deviceIdentities.map((identity) => ({
      ...identity,
      label: deviceNameFromLabel(identity.label),
    })),
  };
}

export async function listShiftAssignments(employeeId: string) {
  return prisma.employeeShiftAssignment.findMany({
    where: { employeeId },
    orderBy: { validFrom: "desc" },
    select: {
      id: true,
      daysOfWeek: true,
      validFrom: true,
      validTo: true,
      shift: { select: { id: true, name: true, startMinute: true, endMinute: true } },
    },
  });
}

export async function listShifts(scope?: BranchScope) {
  let where: Prisma.ShiftWhereInput = { deletedAt: null };
  if (scope) {
    switch (scope.kind) {
      case "branches":
        where = {
          deletedAt: null,
          OR: [{ branchId: { in: scope.branchIds } }, { branchId: null }],
        };
        break;
      case "none":
        where = { id: "__none__" };
        break;
      case "all":
        where = { deletedAt: null };
        break;
    }
  }

  return prisma.shift.findMany({
    where,
    orderBy: [{ isActive: "desc" }, { startMinute: "asc" }],
    select: {
      id: true,
      name: true,
      branchId: true,
      startMinute: true,
      endMinute: true,
      unpaidBreakMinutes: true,
      offOnPublicHolidays: true,
      isActive: true,
      _count: { select: { assignments: { where: { validTo: null } } } },
    },
  });
}

export async function getShift(shiftId: string) {
  return prisma.shift.findUnique({
    where: { id: shiftId },
    select: {
      id: true,
      name: true,
      branchId: true,
      startMinute: true,
      endMinute: true,
      unpaidBreakMinutes: true,
      isActive: true,
    },
  });
}
