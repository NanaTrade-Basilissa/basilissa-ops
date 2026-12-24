"use client";

import { useTransition } from "react";
import dynamic from "next/dynamic";
import {
  Copy,
  ExternalLink,
  MapPin,
  MapPinOff,
  Navigation,
  Pencil,
  Power,
  Wifi,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardAction } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BranchGeofenceDialog } from "@/components/admin/branch-geofence-dialog";
import { toggleGeofenceEnabled, updateBranchGeofence } from "@/lib/modules/branches/actions";

const GeofenceMap = dynamic(
  () => import("@/components/admin/geofence-map").then((m) => m.GeofenceMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-muted/30 text-xs text-muted-foreground">
        Loading interactive map...
      </div>
    ),
  },
);

interface BranchGeofenceCardProps {
  branch: {
    id: string;
    name: string;
    location: string;
    latitude: number | null;
    longitude: number | null;
    geofenceRadiusMeters: number;
    maxAcceptableAccuracyMeters: number;
    geofenceEnabled: boolean;
    wifiBssids?: string[];
  };
  canWrite: boolean;
}

export function BranchGeofenceCard({ branch, canWrite }: BranchGeofenceCardProps) {
  const [isToggling, startTransition] = useTransition();

  const hasCoords = branch.latitude != null && branch.longitude != null;
  const lat = branch.latitude ?? 0;
  const lng = branch.longitude ?? 0;

  const handleToggle = () => {
    if (!hasCoords && !branch.geofenceEnabled) {
      toast.error("Set branch latitude and longitude before enabling geofencing.");
      return;
    }

    const formData = new FormData();
    formData.set("id", branch.id);
    formData.set("nextGeofenceEnabled", (!branch.geofenceEnabled).toString());

    startTransition(async () => {
      try {
        await toggleGeofenceEnabled(formData);
        toast.success(
          !branch.geofenceEnabled
            ? "Geofence enforcement activated."
            : "Geofence enforcement disabled (permissive mode)."
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to toggle geofence";
        toast.error(msg);
      }
    });
  };

  const copyCoords = () => {
    if (!hasCoords) return;
    navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
    toast.success("Coordinates copied to clipboard");
  };

  // OpenStreetMap embed URL centered around branch coordinates
  // ±0.0035 degrees is roughly 350-400 meters window, ideal for viewing 50-250m geofence radius
  const osmBbox = `${lng - 0.0035}%2C${lat - 0.0025}%2C${lng + 0.0035}%2C${lat + 0.0025}`;
  const osmEmbedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${osmBbox}&layer=mapnik&marker=${lat}%2C${lng}`;
  const osmFullUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  const googleMapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;

  return (
    <Card className="rounded-2xl border border-border/60 bg-card overflow-hidden">
      <CardHeader className="pb-3 border-b border-border/40">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Navigation className="size-5 text-foreground shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-bold">Attendance Geofence & Location</CardTitle>
                {branch.geofenceEnabled ? (
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700 font-medium text-[11px] gap-1">
                    <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Enforced
                  </Badge>
                ) : hasCoords ? (
                  <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-700 font-medium text-[11px]">
                    Configured (Disabled)
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-muted-foreground text-[11px]">
                    Coordinates Missing
                  </Badge>
                )}
              </div>
              <CardDescription className="text-xs text-muted-foreground mt-0.5">
                Physical perimeter validation for mobile staff clock-ins and attendance tracking
              </CardDescription>
            </div>
          </div>

          {canWrite && (
            <CardAction className="flex items-center gap-2">
              {hasCoords && (
                <Button
                  size="sm"
                  variant={branch.geofenceEnabled ? "secondary" : "outline"}
                  onClick={handleToggle}
                  disabled={isToggling}
                  className="gap-1.5 text-xs h-8"
                >
                  <Power className="size-3.5" />
                  {branch.geofenceEnabled ? "Disable Fence" : "Enable Fence"}
                </Button>
              )}

              <BranchGeofenceDialog
                branchId={branch.id}
                branchName={branch.name}
                action={updateBranchGeofence.bind(null, branch.id)}
                defaultValues={{
                  latitude: branch.latitude,
                  longitude: branch.longitude,
                  geofenceRadiusMeters: branch.geofenceRadiusMeters,
                  maxAcceptableAccuracyMeters: branch.maxAcceptableAccuracyMeters,
                  geofenceEnabled: branch.geofenceEnabled,
                  wifiBssids: branch.wifiBssids ?? [],
                }}
                trigger={
                  <Button size="sm" variant="default" className="gap-1.5 text-xs h-8">
                    <Pencil className="size-3.5" />
                    Edit Geofence
                  </Button>
                }
              />
            </CardAction>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {hasCoords ? (
          <div>
            {/* Compact Top Settings Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 bg-muted/20 px-5 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="flex items-center gap-1.5">
                  <MapPin className="size-3.5 text-muted-foreground" />
                  <span className="font-mono font-semibold text-foreground">
                    {lat.toFixed(5)}, {lng.toFixed(5)}
                  </span>
                  <button
                    type="button"
                    onClick={copyCoords}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                    title="Copy coordinates"
                  >
                    <Copy className="size-3" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span
                    className={`size-2.5 rounded-full ${
                      branch.geofenceEnabled ? "bg-emerald-600" : "bg-amber-500"
                    }`}
                  />
                  <span className="text-muted-foreground">Geofence:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {branch.geofenceRadiusMeters}m
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-full border border-dashed border-slate-500 bg-slate-500/20" />
                  <span className="text-muted-foreground">GPS tolerance:</span>
                  <span className="font-mono font-semibold text-foreground">
                    ±{branch.maxAcceptableAccuracyMeters}m
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Wifi className="size-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Wi-Fi BSSIDs:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {(branch.wifiBssids ?? []).length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <a
                  href={osmFullUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
                >
                  OpenStreetMap <ExternalLink className="size-2.5" />
                </a>
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
                >
                  Google Maps <ExternalLink className="size-2.5" />
                </a>
              </div>
            </div>

            {/* Full-Width Interactive Map with Live Geofence & Tolerance Circles */}
            <div className="relative h-[380px] w-full bg-muted/20">
              <GeofenceMap
                branchName={branch.name}
                latitude={lat}
                longitude={lng}
                geofenceRadiusMeters={branch.geofenceRadiusMeters}
                maxAcceptableAccuracyMeters={branch.maxAcceptableAccuracyMeters}
                geofenceEnabled={branch.geofenceEnabled}
              />

              {/* Subtle floating legend on map */}
              <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-3 rounded-lg border border-border/70 bg-white/95 px-3 py-1.5 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-xs">
                <span className="flex items-center gap-1.5">
                  <span
                    className={`size-2.5 rounded-full ${
                      branch.geofenceEnabled ? "bg-emerald-600" : "bg-amber-500"
                    }`}
                  />
                  Clock-in zone ({branch.geofenceRadiusMeters}m)
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <span className="size-2.5 rounded-full border border-dashed border-slate-500" />
                  Max GPS tolerance (+{branch.maxAcceptableAccuracyMeters}m)
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-5">
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-muted/10 p-8 text-center h-[260px] space-y-3">
              <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <MapPinOff className="size-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">No GPS Coordinates Configured</p>
                <p className="text-xs text-muted-foreground max-w-xs">
                  Set this branch&apos;s physical latitude and longitude so staff can clock in via mobile.
                </p>
              </div>
              {canWrite && (
                <BranchGeofenceDialog
                  branchId={branch.id}
                  branchName={branch.name}
                  action={updateBranchGeofence.bind(null, branch.id)}
                  defaultValues={{
                    latitude: branch.latitude,
                    longitude: branch.longitude,
                    geofenceRadiusMeters: branch.geofenceRadiusMeters,
                    maxAcceptableAccuracyMeters: branch.maxAcceptableAccuracyMeters,
                    geofenceEnabled: branch.geofenceEnabled,
                    wifiBssids: branch.wifiBssids ?? [],
                  }}
                  trigger={
                    <Button size="sm" variant="outline" className="gap-1.5 text-xs">
                      <MapPin className="size-3.5 text-primary" />
                      Set Coordinates
                    </Button>
                  }
                />
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
