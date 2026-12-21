import type { ProbeReceipt } from "@/platform/contract/probe-review"
import type { Survey } from "@/domain/probing/survey"
import { dimensions } from "@/domain/probing/survey"
import { machineToBed } from "@/domain/anchors/stored-anchors"
import type { JobViewOf } from "./job-view"
import { runStages, stageAtSensor, stageHeight } from "./run-stages"

type CornerRecord = NonNullable<ProbeReceipt["contour"]>[number]

/** Bind each group and tool-setter reading to the same frozen operation. */
export function receipt(
  view: JobViewOf<"ended">,
  survey: Survey,
  connection: string | null
): ProbeReceipt | null {
  const session = view.session
  const review = session?.supervised
  if (
    !session ||
    !review ||
    (survey.source !== "controller" &&
      !(survey.source === "simulator" && review.contour)) ||
    session.runId !== survey.run
  )
    return null
  const { plate } = session
  const { anchors, stockAnchor } = plate.setup
  const stages = runStages(view, session).operations
  const count = review.contour ? 4 : 1
  if (stages?.length !== count) return null
  const records: CornerRecord[] = []
  for (const [index, stage] of stages.entries()) {
    const source = stage.operation.source
    if (
      source.kind !== "probing" ||
      source.task !== "origin" ||
      source.params.routine !== "outside-corner"
    )
      return null
    const group = survey.groups.at(index)
    const points = group?.points ?? [],
      times = group?.times ?? []
    const record: CornerRecord = {
      corner: source.params.corner,
      points,
      times,
      measured: null,
    }
    records.push(record)
    if (
      !anchors ||
      connection !== review.connection ||
      !group ||
      survey.groups.length !== count ||
      points.length !== 6 ||
      times.length !== 6 ||
      !group.routine?.tool ||
      !group.routine.diameter ||
      group.routine.operation !== stage.operation.id
    )
      continue
    const measured = dimensions(survey, group)
    if (!measured || measured.origin[0] === null || measured.origin[1] === null)
      continue
    const sensor = stageAtSensor(stage, source.probe)
    const height = stageHeight(
      stage,
      plate,
      source.params.routine,
      measured.top
    )
    if (sensor === null || !height?.measured || height.height <= 0) continue
    const [x, y] = machineToBed(anchors)([
      measured.origin[0],
      measured.origin[1],
    ])
    // Only the reported position uses the measured effective diameters.
    // The controller origin and the raw contact pairs remain untouched.
    const calibration = review.calibration
    const diameter = group.routine.diameter
    const dx = ((calibration?.x.diameter ?? diameter) - diameter) / 2
    const dy = ((calibration?.y.diameter ?? diameter) - diameter) / 2
    record.measured = {
      xy: [
        x + (record.corner.includes("left") ? dx : -dx),
        y + (record.corner.includes("front") ? dy : -dy),
      ],
      height: height.height,
      support: stockAnchor[2],
      sensor,
      diameter: group.routine.diameter,
      tool: group.routine.tool,
    }
  }
  return {
    id: review.id,
    run: survey.run,
    source: survey.source,
    plate: plate.id,
    connection: review.connection,
    frame: review.frame,
    calibration: review.calibration,
    outcome: view.outcome,
    ...records[0],
    ...(review.contour ? { contour: records } : {}),
  }
}
