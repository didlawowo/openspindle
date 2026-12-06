import type { Vec2 } from "@/domain/geometry/frame"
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
   * Where a turned box truly stands on the bed, when its min and max hold more than it: its
   * underside's corners, in order around it.
   */
  readonly footprint?: readonly Vec2[]
}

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
      // Its underside, corner after corner: x and y are bits 0 and 1 of `boxCorners`' order.
      const footprint = [0, 1, 3, 2].map((index): Vec2 => [
        corners[index][0],
        corners[index][1],
      ])
      return { name, ...pointsBounds(corners), footprint }
    })
  })
}

/** Whether a box stands under a point on the bed: its footprint holds X and Y, edges included. */
export const standsUnder = (
  { min, max }: Pick<Solid, "min" | "max">,
  [x, y]: readonly number[]
) => x >= min[0] && x <= max[0] && y >= min[1] && y <= max[1]

const cross = (o: Vec2, a: Vec2, b: Vec2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

/**
 * Whether a box truly stands under a point on the bed, edges included: inside its footprint when
 * it has one, else inside its min and max. Under a tilted box it may answer no where it stands,
 * which makes the lower piece the one probed: its sides are then checked.
 */
export function holds(solid: Solid, point: Vec2): boolean {
  const { footprint } = solid
  if (!footprint) return standsUnder(solid, point)
  const turns = footprint.map((corner, index) =>
    cross(corner, footprint[(index + 1) % footprint.length], point)
  )
  return turns.every((turn) => turn >= 0) || turns.every((turn) => turn <= 0)
}
