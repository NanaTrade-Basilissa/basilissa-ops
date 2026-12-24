import "server-only";
import {
  AttendanceDirection,
  GeofenceDecision,
  IdentityAssurance,
  LocationAssurance,
  ProviderType,
  TimeAssurance,
  type Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/platform/prisma";
import type { AuditActor } from "@/lib/platform/audit";
import { dateKeyInZone } from "@/lib/platform/date";
import { evaluateGeofence, type GeofenceEvaluationResult, type PunchCoordinates } from "./geofence";
import { ingestEvent, type IngestCommand } from "./ingest";
import type { ProjectedDay } from "./projection";
import { resolveScheduleForDate } from "./schedule";
import { loadHolidayKeys } from "./holidays";
import { isCoveringAt } from "./cover";
import { loadLivePatternsFor } from "./patterns";
import { verifyNearbyWifi, type NearbyWifiObservation } from "./wifi-vouch";
import { redeemPeerVouch } from "./peer-vouch";

export type PeerVouchPayload = {
  token: string;
  bleVerified?: boolean;
  bleRssi?: number | null;
};

export type RecordMobilePunchInput = {
  employeeId: string;
  branchId: string;
  direction: AttendanceDirection;
  coordinates?: PunchCoordinates | null;
  nearbyWifi?: NearbyWifiObservation[];
  peerVouch?: PeerVouchPayload;
  deviceId?: string;
  idempotencyKey?: string;
  occurredAt?: Date;
  isOffline?: boolean;
  actor?: AuditActor;
  _ingestFn?: typeof ingestEvent;
  skipScheduleCheck?: boolean;
};

export type MobilePunchResult =
  | {
      ok: true;
      eventId: string;
      replayed: boolean;
      direction: AttendanceDirection;
      workDateKey: string;
      day: ProjectedDay | null;
      geofenceDecision: GeofenceDecision;
      distanceMeters: number | null;
      flags: string[];
      verificationMethod?: "GPS" | "WIFI_ASSISTED" | "PEER_VOUCH" | "REMOTE" | "NONE";
    }
  | {
      ok: false;
      error:
        | "EMPLOYEE_NOT_FOUND"
        | "EMPLOYEE_NOT_ACTIVE"
        | "BRANCH_NOT_FOUND"
        | "BRANCH_NOT_ASSIGNED"
        | "OUTSIDE_GEOFENCE"
        | "VOUCH_INVALID"
        | "VOUCH_EXPIRED"
        | "VOUCH_ALREADY_USED"
        | "VOUCH_WRONG_BRANCH"
        | "VOUCH_SELF_NOT_ALLOWED"
        | "VOUCH_LIMIT_EXCEEDED"
        | "ALREADY_CLOCKED_IN"
        | "NOT_CLOCKED_IN"
        | "SHIFT_ALREADY_COMPLETED"
        | "NO_SCHEDULED_SHIFT"
        | "INGEST_FAILED";
      message: string;
      distanceMeters?: number | null;
      radiusMeters?: number;
      decision?: GeofenceDecision;
      hasWifiFallback?: boolean;
    };

/**
 * Validates mobile coordinates against branch geofencing and records an attendance
 * event through the provider-agnostic ingest pipeline.
 */
export async function recordMobilePunch(
  input: RecordMobilePunchInput,
): Promise<MobilePunchResult> {
  const {
    employeeId,
    branchId,
    direction,
    coordinates,
    nearbyWifi,
    peerVouch,
    deviceId,
    idempotencyKey,
    occurredAt,
    isOffline,
    actor,
    _ingestFn,
  } = input;

  // 1. Validate employee exists and is active
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      status: true,
      branchAssignments: {
        where: { branchId },
        select: { branchId: true, validFrom: true, validTo: true },
      },
    },
  });

  if (!employee) {
    return {
      ok: false,
      error: "EMPLOYEE_NOT_FOUND",
      message: "Employee not found.",
    };
  }

  if (employee.status !== "ACTIVE") {
    return {
      ok: false,
      error: "EMPLOYEE_NOT_ACTIVE",
      message: "Employee is not active.",
    };
  }

  // Mirrors the ingest pipeline's own check, so the person gets this message
  // rather than a generic refusal: assigned here, or covering a shift here.
  // Same instant the punch is recorded at: the client clock only counts offline.
  const punchAt = isOffline && occurredAt ? occurredAt : new Date();
  const assignedHere = employee.branchAssignments.some(
    (assignment) =>
      assignment.validFrom.getTime() <= punchAt.getTime() &&
      (assignment.validTo === null || assignment.validTo.getTime() > punchAt.getTime()),
  );
  if (!assignedHere && !(await isCoveringAt(employeeId, branchId, punchAt))) {
    return {
      ok: false,
      error: "BRANCH_NOT_ASSIGNED",
      message: "Employee is not assigned to this branch.",
    };
  }

  // 2. Fetch branch geofence configuration
  const branch = await prisma.branch.findUnique({
    where: { id: branchId },
    select: {
      id: true,
      name: true,
      latitude: true,
      longitude: true,
      geofenceRadiusMeters: true,
      maxAcceptableAccuracyMeters: true,
      geofenceEnabled: true,
      wifiBssids: true,
      timezone: true,
      schedulingMode: true,
      fixedShiftStartMinute: true,
      fixedShiftEndMinute: true,
      fixedUnpaidBreakMinutes: true,
      fixedWorkDays: true,
      fixedOffOnPublicHolidays: true,
    },
  });

  if (!branch) {
    return {
      ok: false,
      error: "BRANCH_NOT_FOUND",
      message: "Branch not found.",
    };
  }

  // 3. Resolve today's schedule first so scheduled Remote / WFH days bypass branch geofencing
  const branchTz = branch.timezone || "Africa/Accra";
  const punchNow = occurredAt || new Date();
  const todayKey = dateKeyInZone(punchNow, branchTz);
  const todayDate = new Date(`${todayKey}T00:00:00.000Z`);

  const [shifts, shiftAssignments, exceptions, holidays, patterns] = await Promise.all([
    prisma.shift.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        startMinute: true,
        endMinute: true,
        unpaidBreakMinutes: true,
        offOnPublicHolidays: true,
      },
    }),
    prisma.employeeShiftAssignment.findMany({
      where: {
        employeeId,
        validFrom: { lte: punchNow },
        OR: [{ validTo: null }, { validTo: { gte: punchNow } }],
      },
      select: {
        employeeId: true,
        shiftId: true,
        daysOfWeek: true,
        remoteDaysOfWeek: true,
        validFrom: true,
        validTo: true,
      },
    }),
    prisma.scheduleException.findMany({
      where: {
        employeeId,
        date: todayDate,
      },
      select: { date: true, shiftId: true, type: true, branchId: true, overtimeMinutes: true },
    }),
    loadHolidayKeys(),
    loadLivePatternsFor(employeeId),
  ]);

  const branchFixedSchedule =
    branch.schedulingMode === "FIXED_SCHEDULE" &&
    branch.fixedShiftStartMinute !== null &&
    branch.fixedShiftEndMinute !== null
      ? {
          startMinute: branch.fixedShiftStartMinute,
          endMinute: branch.fixedShiftEndMinute,
          unpaidBreakMinutes: branch.fixedUnpaidBreakMinutes,
          workDays: branch.fixedWorkDays,
          offOnPublicHolidays: branch.fixedOffOnPublicHolidays,
        }
      : null;

  const resolvedSchedule = resolveScheduleForDate(todayKey, {
    timeZone: branchTz,
    shifts,
    assignments: shiftAssignments,
    exceptions: exceptions.map((ex) => ({
      dateKey: todayKey,
      shiftId: ex.shiftId,
      type: ex.type,
      branchId: ex.branchId,
      overtimeMinutes: ex.overtimeMinutes,
    })),
    holidays,
    patterns,
    branchFixedSchedule,
  });

  const isScheduledRemoteToday = Boolean(resolvedSchedule?.isRemote);

  // 4. Evaluate 3-layer location verification:
  //    Layer 1: GPS Geofence (primary)
  //    Layer 2: Android Branch Wi-Fi BSSID (combined upfront or fallback when GPS drifts/fails)
  //    Layer 3: Verified Colleague QR + BLE Vouch (cross-platform iOS & Android fallback)
  const branchWifiBssids = Array.isArray(branch.wifiBssids) ? branch.wifiBssids : [];
  const hasWifiFallback = branchWifiBssids.length > 0;
  const wifiCheck = verifyNearbyWifi(branchWifiBssids, nearbyWifi);

  let geofenceResult: GeofenceEvaluationResult;
  let verificationMethod: "GPS" | "WIFI_ASSISTED" | "PEER_VOUCH" | "REMOTE" | "NONE" =
    isScheduledRemoteToday ? "REMOTE" : "GPS";
  const extraFlags: string[] = [];

  if (coordinates) {
    geofenceResult = evaluateGeofence(
      isScheduledRemoteToday ? { ...branch, geofenceEnabled: false } : branch,
      coordinates,
      direction,
    );
    if (geofenceResult.isAccepted && wifiCheck.matched) {
      extraFlags.push("WIFI_ASSISTED");
    }
  } else if (isScheduledRemoteToday || !branch.geofenceEnabled) {
    geofenceResult = {
      decision: GeofenceDecision.NOT_APPLICABLE,
      distanceMeters: null,
      isAccepted: true,
      rejectionReason: null,
      flags: [],
      locationAssurance: LocationAssurance.NONE,
      geofenceSnapshot: {
        geofenceEnabled: false,
        noGpsFix: true,
        evaluatedAt: new Date().toISOString(),
      },
    };
    verificationMethod = isScheduledRemoteToday ? "REMOTE" : "NONE";
  } else {
    geofenceResult = {
      decision: GeofenceDecision.OUTSIDE,
      distanceMeters: null,
      isAccepted: false,
      rejectionReason: "Your phone could not find your GPS location.",
      flags: ["NO_GPS_FIX"],
      locationAssurance: LocationAssurance.NONE,
      geofenceSnapshot: {
        geofenceEnabled: true,
        noGpsFix: true,
        evaluatedAt: new Date().toISOString(),
      },
    };
  }

  // If GPS failed / rejected, try Layer 2 (Wi-Fi BSSID) then Layer 3 (Peer QR + BLE Vouch)
  if (!geofenceResult.isAccepted) {
    if (wifiCheck.matched) {
      const baseSnap =
        typeof geofenceResult.geofenceSnapshot === "object" &&
        geofenceResult.geofenceSnapshot !== null &&
        !Array.isArray(geofenceResult.geofenceSnapshot)
          ? (geofenceResult.geofenceSnapshot as Record<string, unknown>)
          : {};
      extraFlags.push("WIFI_ASSISTED");
      verificationMethod = "WIFI_ASSISTED";
      geofenceResult = {
        ...geofenceResult,
        decision: GeofenceDecision.INSIDE,
        isAccepted: true,
        rejectionReason: null,
        flags: [...geofenceResult.flags, "WIFI_ASSISTED"],
        geofenceSnapshot: {
          ...baseSnap,
          wifiFallbackMatched: true,
          matchedBssid: wifiCheck.matchedBssid,
          matchedRssi: wifiCheck.matchedRssi,
          scannedWifiCount: wifiCheck.scannedCount,
        } as Prisma.InputJsonValue,
      };
    } else if (peerVouch?.token) {
      const vouchResult = await redeemPeerVouch({
        token: peerVouch.token,
        redeemerEmployeeId: employeeId,
        branchId,
        bleVerified: peerVouch.bleVerified,
        bleRssi: peerVouch.bleRssi,
      });

      if (!vouchResult.ok) {
        return {
          ok: false,
          error: vouchResult.error,
          message: vouchResult.message,
          distanceMeters: geofenceResult.distanceMeters,
          radiusMeters: branch.geofenceRadiusMeters,
          decision: geofenceResult.decision,
          hasWifiFallback,
        };
      }

      const baseSnap =
        typeof geofenceResult.geofenceSnapshot === "object" &&
        geofenceResult.geofenceSnapshot !== null &&
        !Array.isArray(geofenceResult.geofenceSnapshot)
          ? (geofenceResult.geofenceSnapshot as Record<string, unknown>)
          : {};
      extraFlags.push("PEER_VOUCHED");
      if (vouchResult.bleVerified) {
        extraFlags.push("BLE_PROXIMITY_VERIFIED");
      }
      verificationMethod = "PEER_VOUCH";
      geofenceResult = {
        ...geofenceResult,
        decision: GeofenceDecision.INSIDE,
        isAccepted: true,
        rejectionReason: null,
        flags: [
          ...geofenceResult.flags,
          "PEER_VOUCHED",
          ...(vouchResult.bleVerified ? ["BLE_PROXIMITY_VERIFIED"] : []),
        ],
        geofenceSnapshot: {
          ...baseSnap,
          peerVouchMatched: true,
          vouchId: vouchResult.vouchId,
          voucherEmployeeId: vouchResult.voucherEmployeeId,
          voucherName: vouchResult.voucherName,
          bleVerified: vouchResult.bleVerified,
          bleRssi: vouchResult.bleRssi,
        } as Prisma.InputJsonValue,
      };
    } else {
      return {
        ok: false,
        error: "OUTSIDE_GEOFENCE",
        message:
          geofenceResult.rejectionReason ??
          "Clock-in rejected: Outside geofence boundary.",
        distanceMeters: geofenceResult.distanceMeters,
        radiusMeters: branch.geofenceRadiusMeters,
        decision: geofenceResult.decision,
        hasWifiFallback,
      };
    }
  }

  // 4. Stable idempotency key: 30s bucket prevents accidental client double-taps
  const windowBucket = Math.floor(Date.now() / 30_000);
  const stableIdempotencyKey =
    idempotencyKey || `mobile:${employeeId}:${direction}:${windowBucket}`;

  // If this exact idempotencyKey was already ingested (e.g. an online punch
  // timed out on the phone after succeeding on the server, then offline sync
  // retried the same clientPunchId), skip state-transition rejections so
  // ingestEvent can cleanly return `replayed: true`.
  const alreadyIngested = idempotencyKey
    ? await prisma.attendanceEvent.findFirst({
        where: {
          providerType: ProviderType.MOBILE_APP,
          idempotencyKey: stableIdempotencyKey,
        },
        select: { id: true },
      })
    : null;

  // 5. Enforce explicit mobile direction & single-shift policy so a stale
  // mobile button can NEVER silently flip an explicit "Clock In" tap into a
  // "Clock Out" (or vice versa).
  if (!alreadyIngested && !input.skipScheduleCheck) {
    const existingDay = await prisma.attendanceDay.findFirst({
      where: {
        employeeId,
        workDate: todayDate,
      },
      select: {
        actualIn: true,
        actualOut: true,
      },
    });

    if (direction === AttendanceDirection.IN) {
      if (existingDay && existingDay.actualIn !== null && existingDay.actualOut !== null) {
        return {
          ok: false,
          error: "SHIFT_ALREADY_COMPLETED",
          message:
            "You have already completed your shift for today. If you need an adjustment, please contact your manager.",
        };
      }

      if (existingDay && existingDay.actualIn !== null && existingDay.actualOut === null) {
        return {
          ok: false,
          error: "ALREADY_CLOCKED_IN",
          message:
            "You are already clocked in for today. Refresh the app to see your current shift.",
        };
      }

      if (!resolvedSchedule) {
        return {
          ok: false,
          error: "NO_SCHEDULED_SHIFT",
          message:
            "You do not have a shift scheduled for today. Please contact your manager to be added to the rota.",
        };
      }
    } else if (direction === AttendanceDirection.OUT) {
      if (existingDay && existingDay.actualIn !== null && existingDay.actualOut !== null) {
        return {
          ok: false,
          error: "SHIFT_ALREADY_COMPLETED",
          message:
            "You have already clocked out for today. If you need an adjustment, please contact your manager.",
        };
      }

      if (!existingDay || existingDay.actualIn === null) {
        // Allow overnight shift clock-out if yesterday still has an open shift
        const yesterdayDate = new Date(todayDate.getTime() - 24 * 60 * 60 * 1000);
        const openYesterday = await prisma.attendanceDay.findFirst({
          where: {
            employeeId,
            workDate: yesterdayDate,
            actualIn: { not: null },
            actualOut: null,
          },
          select: { id: true },
        });
        if (!openYesterday) {
          return {
            ok: false,
            error: "NOT_CLOCKED_IN",
            message:
              "You have not clocked in yet. Tap Clock In first.",
          };
        }
      }
    }
  }

  // 5. Ingest command construction
  const now = new Date();
  const effectiveOccurredAt = isOffline && occurredAt ? occurredAt : now;
  const timeAssurance = isOffline ? TimeAssurance.DEVICE_UNVERIFIED : TimeAssurance.SERVER;

  const command: IngestCommand = {
    providerType: ProviderType.MOBILE_APP,
    idempotencyKey: stableIdempotencyKey,
    employeeId,
    branchId,
    occurredAt: effectiveOccurredAt,
    sourceReportedAt: isOffline && occurredAt ? occurredAt : undefined,
    directionHint: direction,
    deviceId: deviceId || "web-mobile-client",
    assurance: {
      identity: IdentityAssurance.DEVICE_BOUND,
      location: geofenceResult.locationAssurance,
      time: timeAssurance,
    },
    extraFlags,
    evidence: {
      latitude: coordinates?.latitude,
      longitude: coordinates?.longitude,
      accuracyMeters:
        coordinates ? Math.round(coordinates.accuracyMeters) : undefined,
      distanceMeters: geofenceResult.distanceMeters ?? undefined,
      isMockLocation: Boolean(coordinates?.isMockLocation),
      geofenceDecision: geofenceResult.decision,
      geofenceSnapshot: geofenceResult.geofenceSnapshot,
    },
  };

  const auditActor: AuditActor = actor || {
    userId: employeeId,
    email: null,
    role: "EMPLOYEE",
  };

  const ingest = _ingestFn ?? ingestEvent;
  const result = await ingest(command, auditActor);

  if (!result.ok) {
    return {
      ok: false,
      error: "INGEST_FAILED",
      message: result.message,
    };
  }

  return {
    ok: true,
    eventId: result.eventId,
    replayed: result.replayed,
    direction: result.direction,
    workDateKey: result.workDateKey,
    day: result.day,
    geofenceDecision: geofenceResult.decision,
    distanceMeters: geofenceResult.distanceMeters,
    flags: isOffline ? [...geofenceResult.flags, "OFFLINE_SYNCED"] : geofenceResult.flags,
    verificationMethod,
  };
}
