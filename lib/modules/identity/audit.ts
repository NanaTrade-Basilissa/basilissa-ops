import type { AuditActor } from "@/lib/platform/audit";
import type { Actor } from "./authorization";

/**
 * Maps a signed-in actor onto the fields the audit log stores.
 *
 * The direction matters: identity depends on platform, never the reverse. The
 * audit writer therefore takes plain fields, and this is the one place that
 * knows how to produce them from a session.
 */
/**
 * Combines system roles and custom role name into a single denormalised role string
 * for audit records (e.g. "ADMINISTRATOR,HR" or "DIRECTORS").
 */
export function formatActorRole(
  systemRoles: readonly string[],
  customRoleName?: string | null,
): string | null {
  const parts = new Set<string>();
  for (const role of systemRoles) {
    if (role) parts.add(role);
  }
  if (customRoleName) {
    parts.add(customRoleName);
  }
  if (parts.size === 0) return null;
  return Array.from(parts).sort().join(",");
}

export function auditActorFrom(actor: Actor): AuditActor {
  return {
    userId: actor.userId,
    email: actor.email,
    // Every role held at the time, not just one. A person may act while
    // holding several, and which of them "authorised" an action is a
    // judgement best left to whoever reads the trail later.
    role: formatActorRole(
      actor.assignments.map((assignment) => assignment.role),
      actor.customRole?.name,
    ),
  };
}
