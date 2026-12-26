import { Building2, CalendarClock, Fingerprint, Smartphone } from "lucide-react";
import {
  assignBranch,
  assignShift,
  endBranchAssignment,
  linkDevicePin,
  revokeDeviceIdentity,
  updateEmployee,
} from "@/lib/modules/employees/actions";
import { minutesToTime } from "@/lib/modules/employees/validation";
import type { getEmployee } from "@/lib/modules/employees/server";
import { EmployeeForm } from "@/components/admin/employee-form";
import {
  BranchAssignmentForm,
  DevicePinLinkRow,
  EndAssignmentButton,
  RevokeDeviceButton,
  ShiftAssignmentForm,
} from "@/components/admin/assignment-forms";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatAccraDate } from "@/lib/platform/date";
import type { EmployeeAttendanceHistoryData } from "@/lib/modules/attendance/queries";
import { EmployeeAttendanceTab } from "@/components/admin/employee-attendance-tab";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Employee = NonNullable<Awaited<ReturnType<typeof getEmployee>>>;

/**
 * The actual employee record view, shared by the full page
 * (`employees/[id]`, kept for a direct link) and the Sheet opened from the
 * employees list. `onMutated` re-fetches the Sheet's copy after a change;
 * the page doesn't need it since a Server Action re-render already refreshes
 * the page's own data.
 */
export function EmployeeDetailContent({
  employee,
  branches,
  shifts,
  shiftAssignments,
  canWrite,
  canSchedule,
  attendanceEnabled = true,
  attendanceHistory,
  branchDevices = [],
  onMutated,
}: {
  employee: Employee;
  branches: { id: string; name: string }[];
  shifts: { id: string; name: string; isActive: boolean; startMinute: number; endMinute: number }[];
  shiftAssignments: {
    id: string;
    daysOfWeek: number[];
    validFrom: Date;
    validTo: Date | null;
    shift: { name: string; startMinute: number; endMinute: number };
  }[];
  canWrite: boolean;
  canSchedule: boolean;
  attendanceEnabled?: boolean;
  attendanceHistory?: EmployeeAttendanceHistoryData | null;
  branchDevices?: { id: string; serialNumber: string; label: string | null; branchId: string; branch: { name: string } }[];
  onMutated?: () => void;
}) {
  const profileContent = (
    <div className="space-y-6">

      <div className="flex flex-wrap items-center gap-4">
        {employee.avatarUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={employee.avatarUrl}
            alt={`${employee.firstName} ${employee.lastName}`}
            className="size-14 rounded-full border border-border object-cover shadow-xs"
          />
        ) : (
          <div className="flex size-14 items-center justify-center rounded-full border border-border bg-muted text-base font-bold text-muted-foreground">
            {(employee.firstName?.[0] ?? "").toUpperCase()}
            {(employee.lastName?.[0] ?? "").toUpperCase()}
          </div>
        )}
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="font-heading text-2xl font-bold text-foreground">
            {employee.firstName} {employee.lastName}
          </h2>
          <span className="font-mono text-sm text-muted-foreground">{employee.employeeCode}</span>
          <Badge variant={employee.status === "ACTIVE" ? "default" : "outline"}>
            {employee.status.toLowerCase()}
          </Badge>
          {employee.masterSource === "LOCAL" && (
            <Badge variant="outline" title="Owned here until Odoo exists and adopts this record">
              local record
            </Badge>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Details</CardTitle>
        </CardHeader>
        <CardContent>
          {canWrite ? (
            <EmployeeForm
              action={updateEmployee.bind(null, employee.id)}
              submitLabel="Save changes"
              onSuccess={onMutated}
              defaultValues={{
                employeeCode: employee.employeeCode,
                firstName: employee.firstName,
                lastName: employee.lastName,
                email: employee.email ?? "",
                phone: employee.phone ?? "",
                jobTitle: employee.jobTitle ?? "",
                department: employee.department ?? "",
                status: employee.status,
                hireDate: employee.hireDate?.toISOString().slice(0, 10) ?? "",
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {employee.jobTitle ?? "No job title recorded"}. View only.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="size-4" />
            Branches
          </CardTitle>
          <CardDescription className="text-xs">Authorized clock-in branches.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {employee.branchAssignments.length === 0 ? (
            <p className="text-sm text-destructive">Not assigned to any branch.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {employee.branchAssignments.map((assignment) => (
                <li key={assignment.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="font-medium">{assignment.branch.name}</span>
                  {assignment.isPrimary && <Badge>primary</Badge>}
                  <span className="text-muted-foreground">
                    from {formatAccraDate(assignment.validFrom)}
                    {assignment.validTo ? ` until ${formatAccraDate(assignment.validTo)}` : ""}
                  </span>
                  {canWrite && assignment.validTo === null && (
                    <EndAssignmentButton
                      action={endBranchAssignment}
                      assignmentId={assignment.id}
                      onSuccess={onMutated}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}

          {canWrite && (
            <BranchAssignmentForm
              action={assignBranch.bind(null, employee.id)}
              branches={branches}
              onSuccess={onMutated}
            />
          )}
        </CardContent>
      </Card>

      {branchDevices.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Fingerprint className="size-4" />
              Terminal PINs
            </CardTitle>
            <CardDescription className="text-xs">
              The PIN a fingerprint terminal reports for this person, per branch.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {branchDevices.map((device) => {
                const linked = employee.deviceIdentities?.find(
                  (d) => d.providerType === "FINGERPRINT" && d.deviceId === device.serialNumber,
                );
                return (
                  <DevicePinLinkRow
                    key={device.id}
                    device={device}
                    linkedPin={linked?.externalId ?? null}
                    linkedIdentityId={linked?.id ?? null}
                    linkAction={linkDevicePin.bind(null, employee.id)}
                    revokeAction={revokeDeviceIdentity}
                    canWrite={canWrite}
                    onMutated={onMutated}
                  />
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {attendanceEnabled && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="size-4" />
              Shift
            </CardTitle>
            <CardDescription className="text-xs">Assigned schedule and working days.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {shiftAssignments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No shift assigned.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {shiftAssignments.map((assignment) => (
                  <li key={assignment.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="font-medium">{assignment.shift.name}</span>
                    <span className="text-muted-foreground">
                      {minutesToTime(assignment.shift.startMinute)}–
                      {minutesToTime(assignment.shift.endMinute)}
                    </span>
                    <span className="text-muted-foreground">
                      {[...assignment.daysOfWeek].sort().map((d) => DAY_NAMES[d - 1]).join(" ")}
                    </span>
                    <span className="text-muted-foreground">
                      from {formatAccraDate(assignment.validFrom)}
                      {assignment.validTo ? ` until ${formatAccraDate(assignment.validTo)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {canSchedule &&
              (shifts.length === 0 ? (
                <p className="text-sm text-muted-foreground">No shifts defined yet.</p>
              ) : (
                <ShiftAssignmentForm
                  action={assignShift.bind(null, employee.id)}
                  onSuccess={onMutated}
                  shifts={shifts
                    .filter((shift) => shift.isActive)
                    .map((shift) => ({
                      id: shift.id,
                      label: `${shift.name} (${minutesToTime(shift.startMinute)}–${minutesToTime(shift.endMinute)})`,
                    }))}
                />
              ))}
          </CardContent>
        </Card>
      )}

      {attendanceEnabled && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="size-5 text-primary" />
                <CardTitle>Paired Mobile Devices</CardTitle>
              </div>
              <Badge variant={employee.deviceIdentities && employee.deviceIdentities.length > 0 ? "secondary" : "outline"}>
                {employee.deviceIdentities && employee.deviceIdentities.length > 0
                  ? `${employee.deviceIdentities.length} Bound`
                  : "No Device Bound"}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              Hardware binding preventing proxy clock-ins.
              {" · "}
              <span className="font-medium text-foreground">
                Last mobile login:{" "}
                {employee.lastMobileLoginAt
                  ? new Intl.DateTimeFormat("en-GB", {
                      timeZone: "Africa/Accra",
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }).format(new Date(employee.lastMobileLoginAt))
                  : "Never logged in"}
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(!employee.deviceIdentities || employee.deviceIdentities.length === 0) ? (
              <p className="text-xs text-muted-foreground">
                No mobile device paired. Devices bind automatically on first sign-in.
              </p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {employee.deviceIdentities.map((device) => (
                  <li key={device.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 font-medium">
                        <span>{device.label || "Mobile Device"}</span>
                        <Badge variant="outline" className="text-[11px] font-mono">
                          {device.providerType}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground font-mono">
                        Hardware ID: {device.deviceId ? `${device.deviceId.slice(0, 12)}...` : device.externalId}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Bound on {formatAccraDate(device.enrolledAt)}
                      </p>
                    </div>

                    {canWrite && (
                      <RevokeDeviceButton
                        action={revokeDeviceIdentity}
                        deviceIdentityId={device.id}
                        deviceLabel={device.label}
                        onSuccess={onMutated}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );

  if (!attendanceEnabled) {
    return profileContent;
  }

  return (
    <Tabs defaultValue="profile" className="space-y-6">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="profile">
          <span className="min-w-0 truncate">Profile & Schedule</span>
        </TabsTrigger>
        <TabsTrigger value="attendance">
          <span className="min-w-0 truncate">Attendance & History</span>
          {attendanceHistory && attendanceHistory.summary.exceptionDaysCount > 0 && (
            <Badge variant="destructive" className="h-4 shrink-0 px-1.5 text-[10px] leading-none">
              {attendanceHistory.summary.exceptionDaysCount}
            </Badge>
          )}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="profile">{profileContent}</TabsContent>

      <TabsContent value="attendance" className="pt-2">
        <EmployeeAttendanceTab employeeId={employee.id} history={attendanceHistory} />
      </TabsContent>
    </Tabs>
  );
}

