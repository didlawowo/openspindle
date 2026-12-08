import type { TFunction } from "i18next"
import { MachineCommandSchema, outsideLimits } from "@/machine/contract"
import type {
  AvailabilityKey,
  MachineCommand,
  MachineSnapshot,
  Telemetry,
} from "@/machine/contract"

type DeviceT = TFunction<"device">

/**
 * The machine's state as the Device panel and the Panel show it: the telemetry's state, or
 * why there is none yet.
 */
export function machineState(
  snapshot: Pick<MachineSnapshot, "connection">,
  telemetry: Telemetry | null
): string {
  if (snapshot.connection.device)
    return telemetry ? telemetry.state : "Waiting for status"
  return snapshot.connection.restarting ? "Restarting" : "Disconnected"
}

export function machineStateText(shown: string, t: DeviceT): string {
  if (shown === "Disconnected") return t("panel.stateDisconnected")
  if (shown === "Restarting") return t("panel.stateRestarting")
  if (shown === "Waiting for status") return t("panel.stateWaiting")
  return t(`states.${shown}`, { defaultValue: shown })
}

/**
 * Why a command is unavailable: availability decides; the schema catches out-of-range input
 * before it is sent, and the machine's limits what it would refuse. Null when it may run.
 */
export function commandReason(
  snapshot: Pick<MachineSnapshot, "availability" | "limits">,
  key: AvailabilityKey,
  action: MachineCommand | undefined,
  t: DeviceT
): string | null {
  const entry = snapshot.availability[key]
  if (!entry.allowed) return entry.reason ?? t("common.unavailable")
  if (action && !MachineCommandSchema.safeParse(action).success)
    return t("panel.rangeError")
  return action && snapshot.limits
    ? outsideLimits(action, snapshot.limits)
    : null
}
