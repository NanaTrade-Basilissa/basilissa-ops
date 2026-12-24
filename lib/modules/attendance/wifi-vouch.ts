import "server-only";

/**
 * Server-side Wi-Fi BSSID (router MAC address) verification for Android
 * attendance punches.
 *
 * Why BSSID instead of SSID:
 *   Anyone can rename a phone hotspot or home router to "Basilissa-WiFi",
 *   but faking a specific enterprise router's hardware MAC address (BSSID)
 *   requires deliberate low-level spoofing. The branch's allowed BSSIDs are
 *   NEVER sent to the mobile client; the phone only reports nearby scanned
 *   networks and the server checks for an intersection.
 */

const BSSID_PATTERN = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/;

/** Minimum signal strength (dBm) to count as physically near the router. */
export const MIN_WIFI_RSSI_DBM = -85;

export interface NearbyWifiObservation {
  bssid: string;
  ssid?: string;
  rssi?: number;
}

export interface WifiVerificationResult {
  matched: boolean;
  matchedBssid: string | null;
  matchedRssi: number | null;
  scannedCount: number;
}

/**
 * Normalizes a MAC / BSSID string to lowercase colon-separated format
 * (e.g. "A4-2B-8C-11-22-33" -> "a4:2b:8c:11:22:33"). Returns null if invalid.
 */
export function normalizeBssid(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/-/g, ":");
  if (!BSSID_PATTERN.test(cleaned)) return null;
  // Reject placeholder/empty MACs that some OS versions return when permissions fail
  if (cleaned === "00:00:00:00:00:00" || cleaned === "02:00:00:00:00:00") {
    return null;
  }
  return cleaned;
}

/**
 * Parses a comma/newline/space-separated list of BSSIDs entered by an admin
 * into a deduplicated array of normalized MAC addresses.
 */
export function parseBranchWifiBssids(input: string): {
  bssids: string[];
  invalid: string[];
} {
  const tokens = input
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const bssids = new Set<string>();
  const invalid: string[] = [];

  for (const token of tokens) {
    const normalized = normalizeBssid(token);
    if (normalized) {
      bssids.add(normalized);
    } else {
      invalid.push(token);
    }
  }

  return { bssids: Array.from(bssids), invalid };
}

/**
 * Verifies whether any nearby Wi-Fi observation from the mobile device matches
 * one of the branch's configured router BSSIDs with acceptable signal strength.
 */
export function verifyNearbyWifi(
  branchBssids: string[],
  observations?: NearbyWifiObservation[] | null,
): WifiVerificationResult {
  if (!branchBssids.length || !observations?.length) {
    return {
      matched: false,
      matchedBssid: null,
      matchedRssi: null,
      scannedCount: observations?.length ?? 0,
    };
  }

  const allowed = new Set(
    branchBssids.map((b) => normalizeBssid(b)).filter((b): b is string => Boolean(b)),
  );
  if (allowed.size === 0) {
    return {
      matched: false,
      matchedBssid: null,
      matchedRssi: null,
      scannedCount: observations.length,
    };
  }

  let bestMatch: { bssid: string; rssi: number | null } | null = null;

  for (const obs of observations) {
    const normalized = normalizeBssid(obs.bssid);
    if (!normalized || !allowed.has(normalized)) continue;

    // If RSSI is reported, require it to be within physical proximity range
    if (typeof obs.rssi === "number" && obs.rssi < MIN_WIFI_RSSI_DBM) {
      continue;
    }

    if (
      !bestMatch ||
      (typeof obs.rssi === "number" &&
        (bestMatch.rssi === null || obs.rssi > bestMatch.rssi))
    ) {
      bestMatch = { bssid: normalized, rssi: typeof obs.rssi === "number" ? obs.rssi : null };
    }
  }

  return {
    matched: Boolean(bestMatch),
    matchedBssid: bestMatch?.bssid ?? null,
    matchedRssi: bestMatch?.rssi ?? null,
    scannedCount: observations.length,
  };
}
