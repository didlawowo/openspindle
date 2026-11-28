import { bedPositionOf } from "@/app/workspace/machine-program"
import type { Plate } from "@/domain/plate/plate"
import type { Probe3dCorner } from "@/domain/probing/tasks/origin/params"
import {
  foundPosition,
  originResult,
} from "@/domain/probing/tasks/origin/result"
import { boundTools } from "@/domain/tools/tool-table"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import { stageHeight } from "./run-stages"
import type { OperationStage } from "./run-stages"
import type { JobSubject } from "./job-view"

/** A done Outside corner to set its plate's stock on, once: `key` names its job and operation. */
export type ProbedCorner = {
  readonly key: string
  readonly plateId: string
  /** The device the plate was set up for when it ran: its anchors placed the corner. */
  readonly deviceId: string | null
  readonly corner: Probe3dCorner
  /** Machine X and Y where the routine found the corner. */
  readonly found: readonly [number, number]
  /** The stock's measured thickness; null when the routine measured none. */
  readonly height: number | null
}

/** Where a done Outside corner found the stock's corner; null for any other stage. */
function probedCorner(
  stage: OperationStage,
  subject: JobSubject
): Omit<ProbedCorner, "key" | "plateId" | "deviceId"> | null {
  const { operation, contacts, status } = stage
  const { source } = operation
  if (
    status !== "done" ||
    !contacts ||
    source.kind !== "probing" ||
    source.task !== "origin" ||
    source.params.routine !== "outside-corner"
  )
    return null
  const probeId = boundTools(subject.plate, operation).get(source.probe)
  const ball =
    subject.tools?.find((tool) => tool.id === probeId)?.diameter ?? null
  if (ball === null) return null
  const result = originResult(source.params, ball, contacts.contacts)
  const found = foundPosition(result)
  if (!found) return null
  return {
    corner: source.params.corner,
    found,
    height: stageHeight(stage, subject.plate, result.top),
  }
}

/**
 * The done Outside corners of job `jobId` that are not yet `placed`, in its operations' order.
 */
export function probedCorners(
  jobId: string,
  stages: readonly OperationStage[],
  subject: JobSubject,
  placed: ReadonlySet<string>
): ProbedCorner[] {
  return stages.flatMap((stage) => {
    const key = `${jobId}:${stage.operation.id}`
    if (placed.has(key)) return []
    const corner = probedCorner(stage, subject)
    if (!corner) return []
    const { id, setup } = subject.plate
    return [{ key, plateId: id, deviceId: setup.deviceId, ...corner }]
  })
}

/**
 * The command that sets the plate's stock on a probed corner, its machine X and Y placed on the
 * plate's bed by its anchors; null when the plate is gone, or set up since for another device,
 * whose anchors did not find it.
 */
export function probedStockCommand(
  plates: readonly Plate[],
  probed: ProbedCorner
): WorkspaceCommand | null {
  const plate = plates.find((item) => item.id === probed.plateId)
  if (!plate || plate.setup.deviceId !== probed.deviceId) return null
  const bed = bedPositionOf(plate, [probed.found[0], probed.found[1], 0])
  if (!bed) return null
  return {
    type: "plate.probedStock",
    plateId: plate.id,
    corner: probed.corner,
    at: [bed[0], bed[1]],
    height: probed.height,
  }
}
