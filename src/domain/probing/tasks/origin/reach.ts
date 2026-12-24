import { machineToBed } from "../../../anchors/stored-anchors"
import { kitForPlate } from "../../../fixtures/catalog"
import {
  fixtureSolids,
  holds,
  restingOn,
  solidOutline,
} from "../../../fixtures/solids"
import type { Solid } from "../../../fixtures/solids"
import { gapBetween } from "../../../geometry/convex"
import type { Vec2 } from "../../../geometry/frame"
import { EPSILON } from "../../../geometry/millimetres"
import { rectAt } from "../../../geometry/rect"
import { plateStockShape, stockBox } from "../../../plate/bed-conflicts"
import { plateLabel } from "../../../plate/plate"
import type { Plate } from "../../../plate/plate"
import type { Point3 } from "../../../primitives"
import { boundTools } from "../../../tools/tool-table"
import type { Tool } from "../../../tools/tool"
import { placementHeight } from "../../placement"
import { probingStart } from "./rules"

/**
 * How far off a photo or a typed size may put a piece's sides, mm: an Outside corner's start
 * keeps this much inside the two sides it probes, and its descents this much more than the ball's
 * radius away from the piece it probes and from the other pieces.
 */
export const PLACEMENT_MARGIN = 10

/**
 * How far off the bed's photo may put a clamp, mm: one cut off by the photo's edge was placed
 * 11 mm along its slot from where it was, and its angle is only told to 5°. Until it is locked,
 * which says its place was checked, the probe keeps this much more than the ball's radius away from it.
 */
export const PHOTO_MARGIN = 15

/**
 * How far below the probe another piece's top must be to be passed over, mm: a typed thickness
 * is a few tenths off, and so is what a piece rests on.
 */
const HEIGHT_MARGIN = 1

/** The plate's own stock's name among the pieces: messages call it the stock, in their language. */
// Stryker disable next-line StringLiteral -- a sentinel: every reader compares with STOCK itself
export const STOCK = ""

/** An Outside corner's run, in bed coordinates. */
export type CornerRun = {
  /** Where the routine starts, over the top it touches first: bed X and Y. */
  readonly start: Vec2
  /** Where it comes down beside the X side, then the Y side (`MachineProbing.cornerDescents`). */
  readonly descents: readonly [Vec2, Vec2]
  /** How far below the top it touched it comes down beside the sides, mm. */
  readonly depth: number
  /** The probe's ball diameter, mm. */
  readonly ball: number
  /** The height on the bed it travels at between them; absent at the machine's clearance. */
  readonly travel?: number
}

/**
 * What could break the probe in a corner's run, where, and whether the model already has it hit
 * something (`blocking`) or only closer than the placement margin allows:
 * - `start-off`: the start is off the piece's top, or within the margin of a side it probes;
 * - `lands-on-piece`: a descent comes down on the piece's side, or within the margin of it;
 *   `distance` is the least distance along its axis that keeps it clear, from the same start;
 * - `below-piece`: a descent comes down to or below the piece's underside, onto what it rests on;
 * - `lands-on`: a descent comes down on another piece taller than where it comes down, or within
 *   the margin of it (blocking for another plate's, placed with its own margin);
 * - `sweeps`: at that depth, the search from a descent back to the piece's side meets another piece,
 *   or passes within the margin of it, as for `lands-on`;
 * - `travels-into`: the same for the travel between the start and the descents, at the start's
 *   height where the operation sets one;
 * - `near-photo`: a descent, a search or a travel passes a clamp that is where the photo put it
 *   closer than the photo can tell (`PHOTO_MARGIN`);
 * - `start-too-low`: the start's height is below the piece's top (`top`), or not a millimetre above
 *   it: the probe travels down into the piece before it searches;
 * - `start-over-cutout`: the start is over a cut-out of the stock, or within the margin of one;
 * - `side-cut-out`: a cut-out takes the stock's side away where a search is to touch it, or within
 *   the margin of there;
 * - `out-of-travel`: a descent beyond the kit's work area.
 */
export type ReachHazard = {
  readonly blocking: boolean
  readonly at: Point3
} & (
  | { readonly kind: "start-off" }
  | { readonly kind: "lands-on-piece"; readonly distance: number }
  | { readonly kind: "below-piece"; readonly thickness: number }
  | {
      readonly kind: "lands-on" | "sweeps" | "travels-into" | "near-photo"
      readonly name: string
    }
  | { readonly kind: "start-too-low"; readonly top: number }
  | { readonly kind: "start-over-cutout" | "side-cut-out" }
  | { readonly kind: "out-of-travel" }
)

/** The machine's travel on its bed: its lowest X and Y and its size in X and Y. */
export type BedTravel = {
  readonly origin: Vec2
  readonly size: Vec2
}

/** Whether a stretch of the bed, or a point, comes nearer than `grow` to where a box stands. */
const near = (path: readonly Vec2[], box: Solid, grow: number) =>
  gapBetween(path, solidOutline(box)) < grow

/** The bed point where a search along an axis from a descent meets the side it probes. */
function sideOf(start: Vec2, descent: Vec2, box: Solid, axis: 0 | 1): Vec2 {
  const side = descent[axis] < start[axis] ? box.min[axis] : box.max[axis]
  return axis === 0 ? [side, descent[1]] : [descent[0], side]
}

/**
 * The first of the other solids the probe meets on a stretch of the bed with its ball's underside
 * at `z`, or else comes close to, of those whose top is above `floor`: another plate's (`elsewhere`) blocks within the margin, as its
 * place is as uncertain as the piece's, and so does one the photo placed, within the photo's.
 */
function obstacle(
  kind: "lands-on" | "sweeps" | "travels-into",
  path: readonly Vec2[],
  z: number,
  floor: number,
  radius: number,
  others: readonly Solid[],
  elsewhere: readonly Solid[]
): ReachHazard | undefined {
  const taller = (solid: Solid) => solid.max[2] > floor
  const [own, foreign] = [others.filter(taller), elsewhere.filter(taller)]
  const [x, y] = path[0]
  const at: Point3 = [x, y, z]
  const found = (blocking: boolean, solid: Solid | undefined) =>
    solid && { kind, blocking, at, name: solid.name }
  const photo = [...own, ...foreign].find(
    (solid) => solid.fromPhoto && near(path, solid, radius + PHOTO_MARGIN)
  )
  return (
    found(
      true,
      own.find((solid) => near(path, solid, radius)) ??
        foreign.find((solid) => near(path, solid, radius + PLACEMENT_MARGIN))
    ) ??
    (photo && { kind: "near-photo", blocking: true, at, name: photo.name }) ??
    found(
      false,
      own.find((solid) => near(path, solid, radius + PLACEMENT_MARGIN))
    )
  )
}

/** How far a point lies inside a box's side along an axis, from the side the descent faces. */
function inset(start: Vec2, descent: Vec2, box: Solid, axis: 0 | 1): number {
  // Stryker disable next-line EqualityOperator -- the distance is positive: a descent is never at its start
  if (descent[axis] < start[axis]) return start[axis] - box.min[axis]
  return box.max[axis] - start[axis]
}

/**
 * What in an Outside corner's run over `piece` could hit something: its start off the piece's top
 * or near a side it probes, which the first touch could miss; a descent on or near the piece's
 * side; a descent through the piece's underside; the first touch, a descent, the search back to the side or the
 * travel on or near another solid whose top is above the probe there (`obstacle`).
 */
export function cornerHazards(
  run: CornerRun,
  piece: Solid,
  others: readonly Solid[],
  elsewhere: readonly Solid[]
): ReachHazard[] {
  const radius = run.ball / 2
  const clear = radius + PLACEMENT_MARGIN
  const z = piece.max[2] - run.depth
  const top: Point3 = [run.start[0], run.start[1], piece.max[2]]
  const hazards: ReachHazard[] = []
  const insets = ([0, 1] as const).map((axis) =>
    inset(run.start, run.descents[axis], piece, axis)
  )
  if (!near([run.start], piece, 0))
    hazards.push({ kind: "start-off", blocking: true, at: top })
  else if (insets.some((each) => each < PLACEMENT_MARGIN))
    hazards.push({ kind: "start-off", blocking: false, at: top })
  if (run.travel !== undefined && run.travel < piece.max[2] + HEIGHT_MARGIN)
    hazards.push({
      kind: "start-too-low",
      blocking: true,
      at: [run.start[0], run.start[1], run.travel],
      top: piece.max[2],
    })
  if (piece.fromPhoto)
    hazards.push({
      kind: "near-photo",
      blocking: true,
      at: top,
      name: piece.name,
    })
  // The rest of a fixture the corner is on is the piece as well.
  const apart = others.filter(({ name }) => name !== piece.name)
  // The first touch meets what is as high as the piece; what it rests on is under any search.
  const touched = obstacle(
    "lands-on",
    [run.start],
    piece.max[2],
    piece.max[2] - EPSILON,
    radius,
    apart,
    elsewhere
  )
  if (touched) hazards.push(touched)
  const below = Math.max(z - HEIGHT_MARGIN, piece.min[2])
  for (const axis of [0, 1] as const) {
    const descent = run.descents[axis]
    const at: Point3 = [descent[0], descent[1], z]
    if (near([descent], piece, clear))
      hazards.push({
        kind: "lands-on-piece",
        blocking: near([descent], piece, radius),
        at,
        // Clear from this start, and from the one picked again, half that distance inside.
        distance: Math.max(insets[axis], clear) + clear,
      })
    if (z <= piece.min[2])
      hazards.push({
        kind: "below-piece",
        blocking: true,
        at,
        thickness: piece.max[2] - piece.min[2],
      })
    const side = sideOf(run.start, descent, piece, axis)
    const landing = obstacle(
      "lands-on",
      [descent],
      z,
      below,
      radius,
      others,
      elsewhere
    )
    const search = obstacle(
      "sweeps",
      [descent, side],
      z,
      below,
      radius,
      apart,
      elsewhere
    )
    if (landing) hazards.push(landing)
    // What it only comes down near, the search passes as well: said once, unless it meets it.
    if (search && (!landing || (search.blocking && !landing.blocking)))
      hazards.push(search)
  }
  if (run.travel === undefined) return hazards
  // It goes out over each side and back, then from the second side to over the corner.
  const [sideX, sideY] = run.descents.map((descent, axis) =>
    sideOf(run.start, descent, piece, axis === 0 ? 0 : 1)
  )
  const corner: Vec2 = [sideX[0], sideY[1]]
  for (const path of [
    [run.start, run.descents[0]],
    [run.start, run.descents[1]],
    [sideY, corner],
  ]) {
    const met = obstacle(
      "travels-into",
      path,
      run.travel,
      run.travel - HEIGHT_MARGIN,
      radius,
      apart,
      elsewhere
    )
    if (met) hazards.push(met)
  }
  return hazards
}

/**
 * What in a corner's run over the stock meets a cut-out of it (`cutouts`, on the bed) rather than
 * its material: its start, whose first touch would go through it, or a side it searches for,
 * which is then farther in, or not there.
 */
export function cutoutHazards(
  run: CornerRun,
  stock: Solid,
  cutouts: readonly Solid[]
): ReachHazard[] {
  const radius = run.ball / 2
  const z = stock.max[2] - run.depth
  const meets = (
    kind: "start-over-cutout" | "side-cut-out",
    point: Vec2,
    height: number,
    cuts: readonly Solid[]
  ): ReachHazard[] => {
    if (!cuts.some((cut) => near([point], cut, radius + PLACEMENT_MARGIN)))
      return []
    const blocking = cuts.some((cut) => near([point], cut, radius))
    return [{ kind, blocking, at: [point[0], point[1], height] }]
  }
  return [
    ...meets("start-over-cutout", run.start, stock.max[2], cutouts),
    ...([0, 1] as const).flatMap((axis) => {
      const side = sideOf(run.start, run.descents[axis], stock, axis)
      // One that leaves material along the side leaves the side there to touch.
      const open = cutouts.filter(
        ({ min, max }) =>
          Math.min(
            Math.abs(min[axis] - side[axis]),
            Math.abs(max[axis] - side[axis])
          ) < radius
      )
      return meets("side-cut-out", side, z, open)
    }),
  ]
}

/** The descents outside the machine's travel, as far as its kit gives it. */
export function outOfTravel(run: CornerRun, z: number, travel: BedTravel) {
  const [lowX, lowY] = travel.origin
  return run.descents.flatMap((descent): ReachHazard[] => {
    const within =
      descent[0] >= lowX &&
      descent[1] >= lowY &&
      descent[0] <= lowX + travel.size[0] &&
      descent[1] <= lowY + travel.size[1]
    if (within) return []
    return [
      {
        kind: "out-of-travel",
        blocking: false,
        at: [descent[0], descent[1], z],
      },
    ]
  })
}

/** A plate's Outside corner, the piece it probes, and what in its run could hit something. */
export type OperationReach = {
  readonly operationId: string
  readonly piece: string
  readonly hazards: readonly ReachHazard[]
}

/**
 * What could break the probe in each of `plate`'s Outside corners that start from a stored
 * anchor, among the other plates on the bed (`plates`, their stock and fixtures) and the plate's
 * own stock and fixtures: the piece it probes is the tallest of them under its start, or else the
 * stock. A corner from
 * the probe position, whose start is wherever the probe is, without its probe's ball in the
 * library (`tools`), or on a machine whose kit does not say where its corners come down, is not
 * checked.
 */
export function plateReach(
  plate: Plate,
  plates: readonly Plate[],
  tools: readonly Tool[]
): OperationReach[] {
  const anchors = plate.setup.anchors
  const kit = kitForPlate(plate)
  // Stryker disable next-line OptionalChaining -- the only kit (Z1) has probing
  const descents = kit.probing?.cornerDescents
  // Stryker disable next-line ConditionalExpression,LogicalOperator -- without anchors no start is anchored, so nothing is checked either way
  if (!anchors || !descents) return []
  const own = stockBox(plate)
  const pieces: Solid[] = [
    ...(own ? [{ name: STOCK, ...own }] : []),
    ...fixtureSolids(plate.setup.fixtures),
  ]
  const [left, front] = plate.setup.stockAnchor
  const cutouts = (plate.setup.stock?.cutouts ?? []).flatMap((cut): Solid[] => {
    if (!own) return []
    const { min, max } = rectAt(
      [left + cut.x, front + cut.y],
      [cut.width, cut.depth]
    )
    return [
      {
        name: STOCK,
        min: [min[0], min[1], own.min[2]],
        max: [max[0], max[1], own.max[2]],
      },
    ]
  })
  const foreign = plates.flatMap((other, index): Solid[] => {
    const shape = other.id === plate.id ? null : plateStockShape(other)
    if (!shape) return []
    const name = plateLabel(other, index)
    return (shape.parts ?? [shape]).map(({ min, max }) => ({ name, min, max }))
  })
  const shape = plateStockShape(plate)
  const stocks = [...foreign, ...(shape ? (shape.parts ?? [shape]) : [])]
  const elsewhere = [
    ...foreign,
    ...plates.flatMap((other) =>
      other.id === plate.id
        ? []
        : restingOn(fixtureSolids(other.setup.fixtures), stocks)
    ),
  ]
  const travel: BedTravel = {
    origin: kit.workAreaOrigin,
    size: [kit.workArea[0], kit.workArea[1]],
  }
  return plate.operations.flatMap((operation): OperationReach[] => {
    const { source } = operation
    if (
      // Stryker disable next-line ConditionalExpression,LogicalOperator -- only an origin task has a routine: the next test refuses the others too
      source.kind !== "probing" ||
      // Stryker disable next-line ConditionalExpression -- as above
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
    // Off every piece, the corner is still the stock's: its start is what is wrong.
    const piece =
      pieces
        .filter((solid) => holds(solid, [x, y]))
        .sort((a, b) => b.max[2] - a.max[2])
        .at(0) ?? pieces.at(0)
    if (!piece) return []
    const run: CornerRun = {
      start: [x, y],
      descents: descents([x, y], source.params.corner, source.params.distance),
      depth: source.params.depth,
      ball,
      travel: placementHeight(source.params.placement),
    }
    const rest = pieces.filter((solid) => solid !== piece)
    // On a fixture, heights are its own as placed; on the stock, the fixtures over it rest on it.
    const others = piece.name === STOCK ? restingOn(rest, stocks) : rest
    const hazards = [
      ...cornerHazards(run, piece, others, elsewhere),
      ...(piece.name === STOCK ? cutoutHazards(run, piece, cutouts) : []),
      ...outOfTravel(run, piece.max[2] - run.depth, travel),
    ]
    if (!hazards.length) return []
    return [{ operationId: operation.id, piece: piece.name, hazards }]
  })
}
