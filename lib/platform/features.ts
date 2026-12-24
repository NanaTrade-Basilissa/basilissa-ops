import "server-only";

/**
 * Server-controlled feature flags for the Basilissa mobile app & web platform.
 *
 * Flipping an environment variable on Vercel immediately turns a feature on
 * for all installed mobile apps without needing a new App Store or Play Store
 * release.
 */

export interface MobileFeatureFlags {
  /** Self-service Odoo Payslips view in the mobile Profile screen. */
  payslips: boolean;
}

export function isPayslipsEnabled(): boolean {
  const raw = process.env.FEATURE_PAYSLIPS_ENABLED ?? process.env.NEXT_PUBLIC_FEATURE_PAYSLIPS ?? "";
  return raw.trim().toLowerCase() === "true" || raw.trim() === "1";
}

export function getMobileFeatureFlags(): MobileFeatureFlags {
  return {
    payslips: isPayslipsEnabled(),
  };
}
