import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import { formatActorRole } from "./audit";
import { requirePermission } from "./dal";
import type { AuditLogFilters, AuditLogSearchResult } from "./constants";

export type { AuditLogFilters, AuditLogItem, AuditLogSearchResult } from "./constants";

/**
 * Queries append-only audit trail logs with filtering and pagination.
 * Gated by user:read permission (Administrators and Super Admins).
 */
export async function listAuditLogs(filters: AuditLogFilters): Promise<AuditLogSearchResult> {
  await requirePermission("audit:read");

  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(100, Math.max(10, filters.pageSize ?? 20));
  const skip = (page - 1) * pageSize;

  const whereConditions: Prisma.AuditLogWhereInput[] = [];

  if (filters.startDate) {
    whereConditions.push({
      occurredAt: { gte: new Date(`${filters.startDate}T00:00:00.000Z`) },
    });
  }

  if (filters.endDate) {
    whereConditions.push({
      occurredAt: { lte: new Date(`${filters.endDate}T23:59:59.999Z`) },
    });
  }

  if (filters.action && filters.action !== "all") {
    whereConditions.push({
      action: { startsWith: filters.action },
    });
  }

  if (filters.entityType && filters.entityType !== "all") {
    whereConditions.push({
      entityType: filters.entityType,
    });
  }

  if (filters.actorEmail && filters.actorEmail !== "all") {
    if (filters.actorEmail === "__system__") {
      whereConditions.push({ actorEmail: null, actorUserId: null });
    } else if (filters.actorEmail === "__users__") {
      whereConditions.push({
        OR: [{ actorEmail: { not: null } }, { actorUserId: { not: null } }],
      });
    } else {
      whereConditions.push({
        actorEmail: { equals: filters.actorEmail, mode: "insensitive" },
      });
    }
  }

  if (filters.search && filters.search.trim().length > 0) {
    const s = filters.search.trim();
    whereConditions.push({
      OR: [
        { action: { contains: s, mode: "insensitive" } },
        { entityType: { contains: s, mode: "insensitive" } },
        { entityId: { contains: s, mode: "insensitive" } },
        { actorEmail: { contains: s, mode: "insensitive" } },
      ],
    });
  }

  const where: Prisma.AuditLogWhereInput =
    whereConditions.length > 0 ? { AND: whereConditions } : {};

  const [total, rawItems, distinctActors] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { occurredAt: "desc" },
      skip,
      take: pageSize,
      select: {
        id: true,
        occurredAt: true,
        actorUserId: true,
        actorEmail: true,
        actorRole: true,
        action: true,
        entityType: true,
        entityId: true,
        before: true,
        after: true,
        metadata: true,
      },
    }),
    prisma.auditLog.findMany({
      where: { actorEmail: { not: null } },
      distinct: ["actorEmail"],
      orderBy: { actorEmail: "asc" },
      select: { actorEmail: true },
    }),
  ]);

  // Backfill actorEmail / actorRole for historical rows that captured actorUserId
  // before MFA sign-in and password-reset audit entries included email & custom role.
  const unresolvedUserIds = Array.from(
    new Set(
      rawItems
        .filter((item) => item.actorUserId && (!item.actorEmail || !item.actorRole))
        .map((item) => item.actorUserId!),
    ),
  );

  const userLookup = new Map<string, { email: string; role: string | null }>();
  if (unresolvedUserIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: unresolvedUserIds } },
      select: {
        id: true,
        email: true,
        roleAssignments: { select: { role: true } },
        customRole: { select: { name: true } },
      },
    });
    for (const u of users) {
      userLookup.set(u.id, {
        email: u.email,
        role: formatActorRole(
          u.roleAssignments.map((ra) => ra.role),
          u.customRole?.name,
        ),
      });
    }
  }

  const items = rawItems.map((item) => {
    if (!item.actorUserId || (item.actorEmail && item.actorRole)) return item;
    const resolved = userLookup.get(item.actorUserId);
    if (!resolved) return item;
    return {
      ...item,
      actorEmail: item.actorEmail ?? resolved.email,
      actorRole: item.actorRole ?? resolved.role,
    };
  });

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const actorOptions = distinctActors
    .map((a) => a.actorEmail)
    .filter((email): email is string => Boolean(email));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages,
    actorOptions,
  };
}
