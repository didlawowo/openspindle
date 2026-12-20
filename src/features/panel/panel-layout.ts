import type { MachineSnapshot, Telemetry } from "@/machine/contract"
import { toolText } from "@/features/device/device-format"
import type { JobView, JobViewKind } from "@/features/job/job-view"
import type { JobEta } from "@/features/job/use-job-timeline"

/** The jog steps the Panel offers, in millimetres: fewer than the Device page's, for a finger. */
export const PANEL_JOG_STEPS: readonly number[] = [0.1, 1, 10]

/** Stop shows while a machine is connected, and is hidden without one. */
export function panelShowsStop(
  snapshot: Pick<MachineSnapshot, "connection">
): boolean {
  return snapshot.connection.device !== null
}

/** The time left to show: only from where a followed job is, never the whole plan's time. */
export function panelTimeLeft(eta: JobEta | null): JobEta | null {
  return eta?.remaining ? eta : null
}

/** The job control the Panel offers beside Stop, as the Job tab's toolbar offers it; never Run. */
export function panelJobControl(kind: JobViewKind): "pause" | "resume" | null {
  if (kind === "running") return "pause"
  if (
    kind === "waiting-review" ||
    kind === "paused-before-operation" ||
    kind === "paused-program" ||
    kind === "held"
  )
    return "resume"
  return null
}

export type PanelAxis = { readonly axis: string; readonly value: number | null }

/** The work position's axes: X, Y and Z, and A only when the machine reports one. */
export function panelAxes(telemetry: Telemetry | null): PanelAxis[] {
  const work = telemetry?.work ?? null
  const axes: PanelAxis[] = [
    { axis: "X", value: work?.x ?? null },
    { axis: "Y", value: work?.y ?? null },
    { axis: "Z", value: work?.z ?? null },
  ]
  if (work?.a != null) axes.push({ axis: "A", value: work.a })
  return axes
}

/** Only show progress when the snapshot and the job view both have a job. */
export function panelLayout(
  snapshot: MachineSnapshot,
  telemetry: Telemetry | null,
  view: JobView,
  eta: JobEta | null
) {
  const control = panelJobControl(view.kind)
  const { job } = snapshot
  const requested = telemetry?.requestedTool
  return {
    axes: panelAxes(telemetry),
    tool: toolText(telemetry?.tool),
    requestedTool: requested == null ? null : toolText(requested),
    progress: job && view.kind !== "idle" ? { job, view } : null,
    timeLeft: panelTimeLeft(eta),
    showPause: control === "pause",
    showResume: control === "resume",
    showStop: panelShowsStop(snapshot),
  }
}
