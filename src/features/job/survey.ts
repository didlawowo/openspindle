import type { Survey } from "@/domain/probing/survey"
import { boundTools } from "@/domain/tools/tool-table"
import type { JobViewOf } from "./job-view"

/** Preserve raw reports even if a failed or incomplete sequence cannot be attributed. */
export function collectSurvey(view: JobViewOf<"ended">): Survey | null {
  const { session, job, outcome } = view
  if (!session || session.runId !== job.id) return null
  const { plate, tools } = session
  const routines = plate.operations.flatMap((operation) => {
    const { source } = operation
    if (
      operation.suppressed ||
      source.kind !== "probing" ||
      source.task !== "origin"
    )
      return []
    const id = boundTools(plate, operation).get(source.probe)
    const tool = tools.find((t) => t.id === id)
    const { routine, axes, corner } = source.params
    return [
      {
        operation: operation.id,
        params: { routine, axes, corner },
        tool: tool?.id ?? null,
        diameter: tool?.diameter ?? null,
      },
    ]
  })
  if (!routines.length) return null
  const reports = job.measurements
    .filter((m) => m.kind === "contacts")
    .filter((m) => m.contacts.length > 0)
  const fault = job.error ?? job.faults.at(0)?.message ?? null
  const matched =
    reports.length === routines.length &&
    outcome === "completed" &&
    fault === null
  return {
    run: job.id,
    device: plate.setup.deviceId,
    source: session.surveySource ?? "unknown",
    started: job.startedAt,
    outcome,
    fault: fault?.slice(0, 512) ?? null,
    groups: reports.map((m, i) => ({
      at: m.at,
      line: m.line,
      points: m.contacts,
      times: m.times,
      routine: matched ? routines[i] : null,
    })),
  }
}
