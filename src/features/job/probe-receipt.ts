import type { ProbeReceipt } from "@/platform/contract/probe-review"
import type { Survey } from "@/domain/probing/survey"
import { dimensions } from "@/domain/probing/survey"
import { machineToBed } from "@/domain/anchors/stored-anchors"
import type { JobViewOf } from "./job-view"
import { runStages, stageAtSensor, stageHeight } from "./run-stages"

/** Bind a reply to this window's actual Run, never an imported survey. */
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
    survey.source !== "controller" ||
    session.runId !== survey.run
  )
    return null
  const stage = runStages(view, session).operations?.at(0)
  const source = stage?.operation.source
  if (
    !stage ||
    source?.kind !== "probing" ||
    source.task !== "origin" ||
    source.params.routine !== "outside-corner"
  )
    return null
  const { plate } = session
  const group = survey.groups.at(0)
  const points = group?.points ?? []
  const times = group?.times ?? []
  const result: ProbeReceipt = {
    id: review.id,
    run: survey.run,
    source: "controller",
    plate: plate.id,
    connection: review.connection,
    frame: review.frame,
    corner: source.params.corner,
    outcome: view.outcome,
    points,
    times,
    measured: null,
  }
  const { anchors, stockAnchor } = plate.setup
  if (
    !anchors ||
    connection !== review.connection ||
    !group ||
    survey.groups.length !== 1 ||
    points.length !== 6 ||
    times.length !== 6 ||
    !group.routine?.tool ||
    !group.routine.diameter
  )
    return result
  const measured = dimensions(survey, group)
  if (!measured || measured.origin[0] === null || measured.origin[1] === null)
    return result
  const sensor = stageAtSensor(stage, source.probe)
  const height = stageHeight(stage, plate, source.params.routine, measured.top)
  if (sensor === null || !height?.measured || height.height <= 0) return result
  const [x, y] = machineToBed(anchors)([measured.origin[0], measured.origin[1]])
  result.measured = {
    xy: [x, y],
    height: height.height,
    support: stockAnchor[2],
    sensor,
    diameter: group.routine.diameter,
    tool: group.routine.tool,
  }
  return result
}
