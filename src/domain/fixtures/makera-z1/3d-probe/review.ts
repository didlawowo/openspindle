import { isFresh, isSimulator, machineId } from "@/machine/contract"
import type { MachineSnapshot } from "@/machine/contract"
import { PROBE_3D_TOOL, boundTools } from "../../../tools/tool-table"
import { kitForPlate } from "../../catalog"
import type { Tool } from "../../../tools/tool"
import type { Plate } from "../../../plate/plate"
import { machineToBed } from "../../../anchors/stored-anchors"
import { probingStart } from "../../../probing/tasks/origin/rules"
import {
  plateReach,
  PLACEMENT_MARGIN,
} from "../../../probing/tasks/origin/reach"
import { fixtureSolids } from "../../solids"
import { stockBox } from "../../../plate/bed-conflicts"
import { cornerDescents, routineOf } from "./blocks"

/** A supervised first cycle is deliberately narrower than normal Job.
 * Never advertise a mixed program, a free start or a photo-only origin. */
export function cornerPlan(
  plate: Plate,
  plates: readonly Plate[],
  tools: readonly Tool[],
  program: string
) {
  const { anchors, stock, stockAnchor } = plate.setup
  const operation = plate.operations.at(0)
  if (
    !operation ||
    plate.operations.length !== 1 ||
    operation.suppressed ||
    !stock ||
    stock.cutouts?.length ||
    anchors?.source !== "firmware-config"
  )
    return null
  const { source } = operation
  if (
    source.kind !== "probing" ||
    source.task !== "origin" ||
    source.probe !== PROBE_3D_TOOL
  )
    return null
  const { corner, distance, depth, placement, routine } = source.params
  if (
    routine !== "outside-corner" ||
    placement.kind !== "anchor" ||
    placement.height !== undefined
  )
    return null
  const start = probingStart({ operation, plate, kit: kitForPlate(plate) })
  if (start?.kind !== "anchor") return null
  const toolId = boundTools(plate, operation).get(source.probe)
  const diameter = tools.find((t) => t.id === toolId)?.diameter
  if (
    !diameter ||
    diameter < 0.5 ||
    diameter > 10 ||
    plateReach(plate, plates, tools).length
  )
    return null
  const cycles = program
    .split(/\r?\n/)
    .map(routineOf)
    .filter((c) => c !== null)
  if (
    cycles.length !== 1 ||
    cycles[0].routine !== routine ||
    cycles[0].corner !== corner
  )
    return null
  const bed = machineToBed(anchors)(start.machine)
  const margin = diameter / 2 + PLACEMENT_MARGIN
  if (
    depth >= stock.height ||
    bed[0] < stockAnchor[0] + margin ||
    bed[0] > stockAnchor[0] + stock.width - margin ||
    bed[1] < stockAnchor[1] + margin ||
    bed[1] > stockAnchor[1] + stock.depth - margin
  )
    return null
  // Conservative XY corridors. Human review still covers cable, vertical
  // clearance, unmodelled fixtures and travel to and from the tool setter.
  const obstacles = plates.flatMap((p) => {
    const other = stockBox(p)
    return [
      ...fixtureSolids(p.setup.fixtures),
      ...(other && p.id !== plate.id ? [other] : []),
    ]
  })
  for (const end of cornerDescents(bed, corner, distance)) {
    if (
      obstacles.some((box) =>
        [0, 1].every(
          (i) =>
            Math.min(bed[i], end[i]) - margin <= box.max[i] &&
            Math.max(bed[i], end[i]) + margin >= box.min[i]
        )
      )
    )
      return null
  }
  return {
    corner,
    distance,
    depth,
    diameter,
    start: [start.machine[0], start.machine[1]] as [number, number],
  }
}

export function reviewable(
  snapshot: MachineSnapshot,
  plate: Plate,
  now: number,
  cameraSimulation = false
) {
  const { connection, telemetry: t, anchors, availability } = snapshot
  const device = connection.device
  const stored = plate.setup.anchors
  if (
    !device ||
    !connection.id ||
    connection.status !== "connected" ||
    connection.restarting ||
    connection.restartNeeded ||
    isSimulator(device) !== cameraSimulation ||
    !["Z1", "Z1 Pro"].includes(device.model) ||
    machineId(device) !== plate.setup.deviceId ||
    !stored ||
    stored.source !== "firmware-config" ||
    stored.deviceId !== plate.setup.deviceId ||
    !anchors.value ||
    anchors.value.anchors.length !== stored.anchors.length ||
    anchors.reading ||
    anchors.error ||
    !anchors.value.anchors.every((a, i) => {
      const entry = stored.anchors.at(i)
      return (
        entry?.id === a.id &&
        entry.machinePosition[0] === a.x &&
        entry.machinePosition[1] === a.y
      )
    }) ||
    snapshot.lockout ||
    snapshot.job ||
    !availability.run.allowed ||
    !isFresh(t, now)
  )
    return false
  return (
    t.state === "Idle" &&
    t.units === "mm" &&
    t.machine !== null &&
    t.workOrigin !== null &&
    t.absolute &&
    t.job === null &&
    t.estop === false &&
    t.spindleOn === false &&
    t.spindleRpm === 0 &&
    t.laserMode === false &&
    t.tool === PROBE_3D_TOOL &&
    (t.alarm === null || t.alarm === 0)
  )
}
