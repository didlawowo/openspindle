import type { Vec2 } from "@/domain/geometry/frame"
import { gapBetween } from "@/domain/geometry/convex"
import { EPSILON } from "@/domain/geometry/millimetres"
import { rectCorners } from "@/domain/geometry/rect"
import type { Point3 } from "@/domain/primitives"
import { fixtureModelSolids } from "./catalog"
import {
  boxCorners,
  fixturePointOnBed,
  isBedKind,
  namedFixtures,
  pointsBounds,
} from "./definitions"
import type { FixtureInstance } from "./definitions"

/** A box on the bed that a probe meets, and what it is part of, by the name the plate shows. */
export type Solid = {
  readonly name: string
  readonly min: Point3
  readonly max: Point3
  /**
   * Where a box turned about Z truly stands on the bed, when its min and max hold more than it:
   * its underside's corners, in order around it. A tilted box has none.
   */
  readonly footprint?: readonly Vec2[]
  /** Whether its fixture is where the bed's photo showed it, roughly (`fromPhoto`). */
  readonly fromPhoto?: boolean
}

/** A box's outline on the bed, turned as it truly stands: its corners in order. */
export const solidOutline = (solid: Pick<Solid, "min" | "max" | "footprint">) =>
  solid.footprint ?? rectCorners(solid)

/**
 * Where a plate's enabled fixtures are solid on the bed, but for its bed, which carries the
 * stock: each fixture's boxes (`fixtureModelSolids`) where it stands, turned with it, named as
 * the Fixtures panel lists it.
 */
export function fixtureSolids(fixtures: readonly FixtureInstance[]): Solid[] {
  return namedFixtures(fixtures).flatMap(({ instance, name }) => {
    const { model, kind } = instance.definition
    if (!instance.enabled || !model || isBedKind(kind)) return []
    return fixtureModelSolids(model).map((box) => {
      const corners = boxCorners(box).map((corner) =>
        fixturePointOnBed(instance, corner)
      )
      const bounds = {
        name,
        ...pointsBounds(corners),
        ...(instance.fromPhoto && { fromPhoto: true }),
      }
      if (!lies(instance.rotation)) return bounds
      // Its underside, corner after corner: x and y are bits 0 and 1 of `boxCorners`' order.
      const footprint = [0, 1, 3, 2].map((index): Vec2 => [
        corners[index][0],
        corners[index][1],
      ])
      return { ...bounds, footprint }
    })
  })
}

/**
 * Fixtures' solids as they lie on the stock under them (`stocks`): the project keeps a clamp on
 * the bed, where one reaching over a piece would be inside it, so each is raised, whole, until
 * none of its boxes is inside a piece.
 */
export function restingOn(
  solids: readonly Solid[],
  stocks: readonly Pick<Solid, "min" | "max">[]
): Solid[] {
  const lifts = new Map<string, number>()
  for (const solid of solids)
    for (const stock of stocks) {
      const over =
        gapBetween(solidOutline(solid), solidOutline(stock)) < -EPSILON
      const lift = stock.max[2] - solid.min[2]
      if (over && lift > (lifts.get(solid.name) ?? 0))
        lifts.set(solid.name, lift)
    }
  return solids.map((solid) => {
    const lift = lifts.get(solid.name) ?? 0
    const raised = ([x, y, z]: Point3): Point3 => [x, y, z + lift]
    return { ...solid, min: raised(solid.min), max: raised(solid.max) }
  })
}

/** Whether a box stands under a point on the bed: its footprint holds X and Y, edges included. */
export const standsUnder = (
  { min, max }: Pick<Solid, "min" | "max">,
  [x, y]: readonly number[]
) => x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1]

/** Whether a fixture lies flat, turned only about Z or upside down: its underside is its outline. */
const lies = ([x, y]: Point3) => x % 180 === 0 && y % 180 === 0

const cross = (o: Vec2, a: Vec2, b: Vec2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

/**
 * Whether a box truly stands under a point on the bed, edges included: inside its footprint when
 * it has one, else inside its min and max.
 */
export function holds(solid: Solid, point: Vec2): boolean {
  const { footprint } = solid
  if (!footprint) return standsUnder(solid, point)
  const turns = footprint.map((corner, index) =>
    cross(corner, footprint[(index + 1) % footprint.length], point)
  )
  return turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0)
}
