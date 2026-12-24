import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { prisma } from "@/lib/platform/prisma";
import { requireAuth, can } from "@/lib/modules/identity/server";
import { SYSTEM_FEATURE_FLAG_KEYS } from "@/lib/platform/features";
import { FeatureFlagsTable, type FeatureFlagRow } from "@/components/admin/feature-flags-table";

export const metadata: Metadata = { title: "Feature Flags" };
export const dynamic = "force-dynamic";

export default async function FeatureFlagsPage() {
  const actor = await requireAuth();
  if (!can(actor, "releases:read") && !can(actor, "user:read")) {
    redirect("/admin");
  }

  const rows = await prisma.featureFlag.findMany({
    orderBy: [{ createdAt: "asc" }],
  });

  const initialFlags: FeatureFlagRow[] = rows.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    description: r.description,
    enabled: r.enabled,
    updatedBy: r.updatedBy,
    updatedAt: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Accra",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(r.updatedAt),
    isSystem: SYSTEM_FEATURE_FLAG_KEYS.has(r.key),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 border-b border-border/50 pb-4">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/15 text-foreground">
          <SlidersHorizontal className="size-5" />
        </div>
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
            Feature Flags
          </h1>
          <p className="text-sm text-muted-foreground">
            Turn mobile and dashboard capabilities on or off live without redeploying.
          </p>
        </div>
      </div>

      <FeatureFlagsTable initialFlags={initialFlags} />
    </div>
  );
}
