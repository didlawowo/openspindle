import { kitForSetup } from "../fixtures/catalog"
import type { BedPiece } from "../fixtures/bed-pieces"
import { stockSupportHeight } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { newId, toMicrometre } from "../primitives"
import { STOCK_CUTOUT_LIMIT, UNSPECIFIED_STOCK_NAME } from "../stock/stock"
import type { Stock } from "../stock/stock"
import { createPlate, notice } from "./plate"
import type { Plate, PlateSetup } from "./plate"

/** A piece the photo proposes, as the user takes it. */
export type TakenPiece = {
  readonly name: string
  readonly piece: BedPiece
  /** Its thickness, which the photo does not tell, in millimetres. */
  readonly thickness: number
}

/** How far a point is from a piece's footprint; 0 over it. */
function distanceTo(
  { corner, width, depth }: BedPiece,
  [x, y]: readonly number[]
) {
  const beyond = (value: number, low: number, size: number) =>
    Math.max(low - value, 0, value - low - size)
  return Math.hypot(beyond(x, corner[0], width), beyond(y, corner[1], depth))
}

/**
 * A plate for each piece taken from the bed's photo, on `setup`'s bed and with its other
 * fixtures: its stock where the photo shows it, of a material the photo does not tell, the work
 * origin on its top front-left corner. The setup's fixtures of a definition in `found` give way to the
 * `clamps` the photo shows, each on the plate of the piece nearest to it: one clamp on the bed is
 * one fixture. `message` is the notice each plate keeps until it is dismissed.
 */
export function platesFromPhoto(
  setup: PlateSetup,
  taken: readonly TakenPiece[],
  clamps: readonly FixtureInstance[],
  found: ReadonlySet<string>,
  message: string
): Plate[] {
  const kept = setup.fixtures.filter(
    ({ definition }) => !found.has(definition.id)
  )
  const nearest = clamps.map(({ position }) =>
    taken.reduce(
      (best, { piece }, index) =>
        distanceTo(piece, position) < distanceTo(taken[best].piece, position)
          ? index
          : best,
      0
    )
  )
  const floor = kitForSetup(setup).tableTop
  return taken.map(({ name, piece, thickness }, index) => {
    const { corner, width, depth, cutouts } = piece
    const stock: Stock = {
      id: newId(),
      name: UNSPECIFIED_STOCK_NAME,
      material: "Unspecified",
      color: "#a9b3c0",
      width,
      depth,
      height: thickness,
      ...(cutouts.length && {
        cutouts: cutouts.slice(0, STOCK_CUTOUT_LIMIT),
      }),
    }
    const [x, y] = corner
    const z = stockSupportHeight(kept, corner, stock, floor)
    const plate = createPlate({
      ...setup,
      stock,
      stockSource: "assigned",
      stockAnchor: [x, y, z],
      stockRelativeTo: null,
      workOrigin: [x, y, toMicrometre(z + thickness)],
      workOriginAnchor: null,
      machineOrigin: false,
      fixtures: [...kept, ...clamps.filter((_, at) => nearest[at] === index)],
    })
    return { ...plate, name, notices: [notice(message)] }
  })
}
