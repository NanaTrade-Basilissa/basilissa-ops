"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

interface GeofenceMapProps {
  branchName: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  maxAcceptableAccuracyMeters: number;
  geofenceEnabled: boolean;
}

/**
 * Interactive OpenStreetMap (Leaflet) view rendering:
 *  1. The exact branch center marker
 *  2. The solid geofence perimeter circle (exact meters)
 *  3. The dashed GPS accuracy tolerance outer ring (radius + tolerance)
 */
export function GeofenceMap({
  branchName,
  latitude,
  longitude,
  geofenceRadiusMeters,
  maxAcceptableAccuracyMeters,
  geofenceEnabled,
}: GeofenceMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [latitude, longitude],
      zoom: 17,
      scrollWheelZoom: false,
      attributionControl: false,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    layerGroupRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const center: L.LatLngExpression = [latitude, longitude];
    const fenceColor = geofenceEnabled ? "#16A34A" : "#D97706";

    // Outer dashed GPS accuracy tolerance ring
    const outerCircle = L.circle(center, {
      radius: geofenceRadiusMeters + maxAcceptableAccuracyMeters,
      color: "#64748B",
      weight: 1.5,
      dashArray: "6 6",
      fillColor: "#64748B",
      fillOpacity: 0.06,
    }).addTo(group);

    // Primary geofence boundary circle (exact meters)
    const innerCircle = L.circle(center, {
      radius: geofenceRadiusMeters,
      color: fenceColor,
      weight: 2.5,
      fillColor: fenceColor,
      fillOpacity: 0.16,
    }).addTo(group);

    // Branch center dot
    L.circleMarker(center, {
      radius: 7,
      color: "#FFFFFF",
      weight: 2.5,
      fillColor: "#111827",
      fillOpacity: 1,
    })
      .bindTooltip(`${branchName} · ${geofenceRadiusMeters}m geofence`, {
        direction: "top",
        offset: [0, -8],
      })
      .addTo(group);

    // Fit map cleanly around the geofence & tolerance rings
    const bounds = outerCircle.getBounds().extend(innerCircle.getBounds());
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 18 });
  }, [
    branchName,
    latitude,
    longitude,
    geofenceRadiusMeters,
    maxAcceptableAccuracyMeters,
    geofenceEnabled,
  ]);

  return <div ref={containerRef} className="h-full w-full z-0" />;
}
