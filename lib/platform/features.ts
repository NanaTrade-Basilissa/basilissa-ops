import "server-only";
import { prisma } from "@/lib/platform/prisma";

/**
 * Database-backed feature flags managed from `/admin/feature-flags`.
 *
 * Every flag can be toggled on or off live from the Admin Dashboard without
 * redeploying Vercel or releasing a new mobile app build. Falls back safely
 * to environment variables if a flag row does not exist yet.
 */

export const SYSTEM_FEATURE_FLAG_KEYS = new Set([
  "payslips",
  "self_service_profile",
  "chat",
]);

export interface MobileFeatureFlags {
  /** Self-service Odoo Payslips view in the mobile Profile screen. */
  payslips: boolean;
  /** Self-service Profile Update screen in the mobile Profile tab. */
  selfServiceProfile: boolean;
  /** Slack-style Staff Chat (Channels & Direct Messages). */
  chat: boolean;
  /** Dynamic map of all enabled/disabled flags keyed by slug for future mobile features. */
  flags: Record<string, boolean>;
}

function parseBoolEnv(raw?: string): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1";
}

function envFallbackFor(key: string): boolean {
  if (key === "payslips") {
    return parseBoolEnv(
      process.env.FEATURE_PAYSLIPS_ENABLED ?? process.env.NEXT_PUBLIC_FEATURE_PAYSLIPS,
    );
  }
  if (key === "self_service_profile") {
    return parseBoolEnv(
      process.env.FEATURE_SELF_SERVICE_PROFILE_ENABLED ??
        process.env.NEXT_PUBLIC_FEATURE_SELF_SERVICE_PROFILE,
    );
  }
  return false;
}

export async function isFeatureEnabled(key: string): Promise<boolean> {
  try {
    const row = await prisma.featureFlag.findUnique({
      where: { key },
      select: { enabled: true },
    });
    if (row) return row.enabled;
  } catch {
    // Fall back to env if table is unavailable during early boot
  }
  return envFallbackFor(key);
}

export async function isPayslipsEnabled(): Promise<boolean> {
  return isFeatureEnabled("payslips");
}

export async function isSelfServiceProfileEnabled(): Promise<boolean> {
  return isFeatureEnabled("self_service_profile");
}

export async function isChatEnabled(): Promise<boolean> {
  return isFeatureEnabled("chat");
}

export async function getMobileFeatureFlags(): Promise<MobileFeatureFlags> {
  const flags: Record<string, boolean> = {};
  try {
    const rows = await prisma.featureFlag.findMany({
      select: { key: true, enabled: true },
      orderBy: { key: "asc" },
    });
    for (const row of rows) {
      flags[row.key] = row.enabled;
    }
  } catch {
    // Fallback below
  }

  const payslips =
    "payslips" in flags ? flags.payslips : envFallbackFor("payslips");
  const selfServiceProfile =
    "self_service_profile" in flags
      ? flags.self_service_profile
      : envFallbackFor("self_service_profile");
  const chat = "chat" in flags ? flags.chat : true;

  flags.payslips = payslips;
  flags.self_service_profile = selfServiceProfile;
  flags.chat = chat;

  return {
    payslips,
    selfServiceProfile,
    chat,
    flags,
  };
}
