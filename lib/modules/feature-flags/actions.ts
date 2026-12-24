"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import {
  requireAuth,
  requireMfaIfNeeded,
  can,
  auditActorFrom,
} from "@/lib/modules/identity/server";
import { recordAudit } from "@/lib/platform/audit";
import { SYSTEM_FEATURE_FLAG_KEYS } from "@/lib/platform/features";

const flagKeySchema = z
  .string()
  .trim()
  .min(2, "Key must be at least 2 characters.")
  .max(64, "Key must be at most 64 characters.")
  .regex(
    /^[a-z0-9]+(?:_[a-z0-9]+)*$/,
    "Key must be lowercase snake_case (e.g. payslips or self_service_profile).",
  );

const createFlagSchema = z.object({
  key: flagKeySchema,
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(120),
  description: z.string().trim().max(300).optional().default(""),
  enabled: z.boolean().optional().default(false),
});

async function requireFeatureFlagAdmin() {
  const actor = await requireAuth();
  await requireMfaIfNeeded(actor);
  if (!can(actor, "releases:read") && !can(actor, "user:read")) {
    throw new Error("You do not have permission to manage feature flags.");
  }
  return actor;
}

export async function toggleFeatureFlagAction(input: {
  id: string;
  enabled: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await requireFeatureFlagAdmin();

    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.featureFlag.findUniqueOrThrow({ where: { id: input.id } });
      const after = await tx.featureFlag.update({
        where: { id: input.id },
        data: {
          enabled: input.enabled,
          updatedBy: actor.name || actor.email || actor.userId,
        },
      });

      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "feature_flag.toggled",
          entityType: "FeatureFlag",
          entityId: after.id,
          before: { key: before.key, enabled: before.enabled },
          after: { key: after.key, enabled: after.enabled },
        },
        tx,
      );

      return after;
    });

    revalidatePath("/admin/feature-flags");
    return { ok: Boolean(updated) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to update feature flag.",
    };
  }
}

export async function createFeatureFlagAction(input: {
  key: string;
  name: string;
  description?: string;
  enabled?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await requireFeatureFlagAdmin();

    const parsed = createFlagSchema.safeParse({
      ...input,
      key: input.key.trim().toLowerCase().replace(/[\s-]+/g, "_"),
    });
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid feature flag." };
    }

    await prisma.$transaction(async (tx) => {
      const created = await tx.featureFlag.create({
        data: {
          key: parsed.data.key,
          name: parsed.data.name,
          description: parsed.data.description,
          enabled: parsed.data.enabled,
          updatedBy: actor.name || actor.email || actor.userId,
        },
      });

      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "feature_flag.created",
          entityType: "FeatureFlag",
          entityId: created.id,
          after: { key: created.key, name: created.name, enabled: created.enabled },
        },
        tx,
      );
    });

    revalidatePath("/admin/feature-flags");
    return { ok: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, error: "A feature flag with that key already exists." };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to create feature flag.",
    };
  }
}

export async function deleteFeatureFlagAction(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const actor = await requireFeatureFlagAdmin();

    const existing = await prisma.featureFlag.findUnique({ where: { id } });
    if (!existing) {
      return { ok: false, error: "Feature flag not found." };
    }
    if (SYSTEM_FEATURE_FLAG_KEYS.has(existing.key)) {
      return { ok: false, error: "Built-in system flags cannot be deleted—toggle them off instead." };
    }

    await prisma.$transaction(async (tx) => {
      await tx.featureFlag.delete({ where: { id } });
      await recordAudit(
        {
          actor: auditActorFrom(actor),
          action: "feature_flag.deleted",
          entityType: "FeatureFlag",
          entityId: id,
          before: { key: existing.key, name: existing.name, enabled: existing.enabled },
        },
        tx,
      );
    });

    revalidatePath("/admin/feature-flags");
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to delete feature flag.",
    };
  }
}
