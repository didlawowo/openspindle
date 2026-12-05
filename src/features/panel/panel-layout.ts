import type { Telemetry } from "@/machine/contract"
import type { JobViewKind } from "@/features/job/job-view"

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
