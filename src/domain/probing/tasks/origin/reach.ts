import { machineToBed } from "../../../anchors/stored-anchors"
import { kitForPlate } from "../../../fixtures/catalog"
import { fixtureSolids } from "../../../fixtures/solids"
import type { Solid } from "../../../fixtures/solids"
import { stockBox } from "../../../plate/bed-conflicts"
import type { Plate } from "../../../plate/plate"
import type { Point3 } from "../../../primitives"
import { boundTools } from "../../../tools/tool-table"
import type { Tool } from "../../../tools/tool"
import { cornerInward } from "./params"
import type { Probe3dCorner } from "./params"
import { probingStart } from "./rules"

/**
 * How far off a photo or a typed size may put the stock's sides, mm: an Outside corner's
 * descents keep this much more than the ball's radius away from the stock's sides, and its start
 * this much inside them. Placing by the bed's photo was off by up to 3.7 mm on a Z1 (2026-11-28).
 */
export const PLACEMENT_MARGIN = 10

/** An Outside corner's run, in bed coordinates. */
export type CornerRun = {
  /** Where the routine starts, over the stock's top: bed X and Y. */
  readonly start: readonly [number, number]
  readonly corner: Probe3dCorner
  /** How far the probe moves out in X and in Y before it comes down beside each side, mm. */
  readonly distance: readonly [number, number]
  /** How far below the top it touched it comes down beside the sides, mm. */
  readonly depth: number
  /** The probe's ball diameter, mm. */
  readonly ball: number
}

/** What could break the probe in a corner's run: where, and what is in the way. */
export type ReachHazard =
  | { readonly kind: "start-off-stock"; readonly at: Point3 }
  | { readonly kind: "lands-on-stock"; readonly at: Point3 }
  | { readonly kind: "lands-on"; readonly at: Point3; readonly name: string }
  | { readonly kind: "out-of-travel"; readonly at: Point3 }

/** The machine's travel on its bed: its lowest X and Y and its size in X and Y. */
export type BedTravel = {
  readonly origin: readonly [number, number]
  readonly size: readonly [number, number]
}

/**
 * Where an Outside corner's probe comes down beside each side, bed X and Y: it moves out from its
 * start by Distance X, then back over the start and out by Distance Y (the firmware's M480.1–4,
 * `makera-z1/firmware.ts`).
 */
export function cornerDescents(
  run: Pick<CornerRun, "start" | "corner" | "distance">
): readonly [readonly [number, number], readonly [number, number]] {
  const [inX, inY] = cornerInward(run.corner)
  const [x, y] = run.start
  return [
    [x - inX * run.distance[0], y],
    [x, y - inY * run.distance[1]],
  ]
}

/** Whether bed point `[x, y]` lies over a box's footprint grown by `grow` on every side. */
const over = ([x, y]: readonly [number, number], box: Solid, grow: number) =>
  x > box.min[0] - grow &&
  x < box.max[0] + grow &&
  y > box.min[1] - grow &&
  y < box.max[1] + grow

/**
 * What in an Outside corner's run on `stock` could hit something: a start not well inside the
 * stock's top, which the first touch would miss; a descent too close to the stock's sides, which
 * comes down on its edge; a descent over another solid (`others`: other plates' stock, fixtures)
 * whose top is above the depth it comes down to; a descent outside the machine's travel.
 */
export function cornerHazards(
  run: CornerRun,
  stock: Solid,
  others: readonly Solid[],
  travel: BedTravel
): ReachHazard[] {
  const radius = run.ball / 2
  const z = stock.max[2] - run.depth
  const hazards: ReachHazard[] = []
  const inside = {
    ...stock,
    min: [
      stock.min[0] + PLACEMENT_MARGIN,
      stock.min[1] + PLACEMENT_MARGIN,
      stock.min[2],
    ],
    max: [
      stock.max[0] - PLACEMENT_MARGIN,
      stock.max[1] - PLACEMENT_MARGIN,
      stock.max[2],
    ],
  } satisfies Solid
  if (!over(run.start, inside, 0))
    hazards.push({
      kind: "start-off-stock",
      at: [run.start[0], run.start[1], stock.max[2]],
    })
  for (const descent of cornerDescents(run)) {
    const at: Point3 = [descent[0], descent[1], z]
    const [lowX, lowY] = travel.origin
    const within =
      descent[0] >= lowX &&
      descent[1] >= lowY &&
      descent[0] <= lowX + travel.size[0] &&
      descent[1] <= lowY + travel.size[1]
    if (!within) hazards.push({ kind: "out-of-travel", at })
    if (over(descent, stock, radius + PLACEMENT_MARGIN))
      hazards.push({ kind: "lands-on-stock", at })
    const hit = others.find(
      (solid) => solid.max[2] > z && over(descent, solid, radius)
    )
    if (hit) hazards.push({ kind: "lands-on", at, name: hit.name })
  }
  return hazards
}

/** A plate's Outside corner and what in its run could hit something. */
export type OperationReach = {
  readonly operationId: string
  readonly hazards: readonly ReachHazard[]
}

/**
 * What could break the probe in each of `plate`'s Outside corners that start from a stored
 * anchor, among the other plates on the bed (`plates`) and the fixtures; a corner from the probe
 * position, whose start is wherever the probe is, or without its probe's ball in the library
 * (`tools`), is not checked.
 */
export function plateReach(
  plate: Plate,
  plates: readonly Plate[],
  tools: readonly Tool[]
): OperationReach[] {
  const own = stockBox(plate)
  const anchors = plate.setup.anchors
  if (!own || !anchors) return []
  const kit = kitForPlate(plate)
  const stock: Solid = { name: "the stock", ...own }
  const others: Solid[] = [
    ...fixtureSolids(plate.setup.fixtures),
    ...plates.flatMap((other): Solid[] => {
      const box = other.id === plate.id ? null : stockBox(other)
      return box ? [{ name: other.name, ...box }] : []
    }),
  ]
  const travel: BedTravel = {
    origin: kit.workAreaOrigin,
    size: [kit.workArea[0], kit.workArea[1]],
  }
  return plate.operations.flatMap((operation): OperationReach[] => {
    const { source } = operation
    if (
      source.kind !== "probing" ||
      source.task !== "origin" ||
      source.params.routine !== "outside-corner"
    )
      return []
    const start = probingStart({ operation, plate, kit })
    const probeId = boundTools(plate, operation).get(source.probe)
    const ball = tools.find((tool) => tool.id === probeId)?.diameter
    if (start?.kind !== "anchor" || ball === undefined || ball === null)
      return []
    const [x, y] = machineToBed(anchors)(start.machine)
    const run: CornerRun = {
      start: [x, y],
      corner: source.params.corner,
      distance: source.params.distance,
      depth: source.params.depth,
      ball,
    }
    const hazards = cornerHazards(run, stock, others, travel)
    return hazards.length ? [{ operationId: operation.id, hazards }] : []
  })
}
