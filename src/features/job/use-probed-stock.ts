import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { bedPositionOf } from "@/app/workspace/machine-program"
import { kitForPlate } from "@/domain/fixtures/catalog"
import {
  foundPosition,
  measuredHeight,
  originResult,
} from "@/domain/probing/tasks/origin/result"
import { boundTools } from "@/domain/tools/tool-table"
import { log } from "@/app/errors/log"
import { runStages, stageAtSensor } from "./run-stages"
import type { OperationStage } from "./run-stages"
import type { JobSubject, JobView } from "./job-view"

/** The probed corners already placed, by job and operation: each is placed once. */
const placed = new Set<string>()

/**
 * Where a done Outside corner found the stock's corner, in machine coordinates, and the stock's
 * thickness when it measured one; null for any other stage.
 */
function probedCorner(stage: OperationStage, subject: JobSubject) {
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
  const kit = kitForPlate(subject.plate)
  const height = measuredHeight(
    kit.probing?.routineTop,
    result.top,
    stageAtSensor(stage, source.probe),
    subject.plate.setup.stockAnchor[2]
  )
  return { corner: source.params.corner, found, height }
}

/**
 * Once an Outside corner of this window's job is done, its plate's stock takes the place and the
 * thickness the probe found, with the design on it, so the programs run after it start from
 * there (`plate.probedStock`).
 */
export function useProbedStock(view: JobView, subject: JobSubject | null) {
  const { t } = useTranslation("job")
  const workspace = useWorkspaceStore()
  const jobId = view.kind !== "idle" && view.session ? view.job.id : null
  const stages = runStages(view, subject)
  const pending =
    jobId && subject
      ? (stages.operations ?? []).flatMap((stage) => {
          const key = `${jobId}:${stage.operation.id}`
          if (placed.has(key)) return []
          const corner = probedCorner(stage, subject)
          return corner
            ? [
                {
                  key,
                  plateId: subject.plate.id,
                  deviceId: subject.plate.setup.deviceId,
                  ...corner,
                },
              ]
            : []
        })
      : []
  const next = pending.at(0)
  useEffect(() => {
    if (!next || placed.has(next.key)) return
    placed.add(next.key)
    const plate = workspace.state.plates.find(
      (item) => item.id === next.plateId
    )
    // The corner is placed with the anchors it was found from: not on a plate moved to another device.
    if (!plate || plate.setup.deviceId !== next.deviceId) {
      log.warn("probed stock not placed: plate gone or on another device", {
        plateId: next.plateId,
      })
      return
    }
    const bed = bedPositionOf(plate, [next.found[0], next.found[1], 0])
    if (!bed) return
    const [x, y] = bed
    const result = workspace.dispatch({
      type: "plate.probedStock",
      plateId: plate.id,
      corner: next.corner,
      at: [x, y],
      height: next.height,
    })
    if (result.ok) {
      log.info("probed stock placed", { plateId: plate.id, key: next.key })
      toast.success(t("probe3d.stockPlaced"))
      return
    }
    log.warn("probed stock not placed", {
      plateId: plate.id,
      error: result.error,
    })
    toast.error(t("probe3d.stockNotPlaced"), { description: result.error })
  }, [next, workspace, t])
}
