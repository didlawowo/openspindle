import { kitForSetup } from "../fixtures/catalog"
import { stockPlace } from "../fixtures/bed-objects"
import type { PlanePoint } from "../fixtures/bed-photo"
import { heldStock } from "../fixtures/bed-pieces"
import type { BedFindings, BedPiece } from "../fixtures/bed-pieces"
import { stockSupportHeight } from "../fixtures/definitions"
import type { FixtureInstance } from "../fixtures/definitions"
import { newId, toMicrometre } from "../primitives"
import { STOCK_CUTOUT_LIMIT, UNSPECIFIED_STOCK_NAME } from "../stock/stock"
import type { Stock } from "../stock/stock"
import type { WorkspaceCommand } from "../workspace/workspace"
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

/** What is taken from the bed's photo. */
export type PhotoChoice = {
  /** Pieces that become plates of their own. */
  readonly added: readonly TakenPiece[]
  /** Pieces that are the stock of plates there are, and where that stock goes (`photoPlace`). */
  readonly moved: readonly {
    readonly plate: Plate
    readonly piece: BedPiece
    readonly place: PlanePoint
  }[]
  readonly clamps: readonly FixtureInstance[]
  /** The definitions of the clamps the photo shows, taken or not. */
  readonly found: ReadonlySet<string>
}

/** How near, in mm, a clamp of the same kind on a plate is the one the photo shows. */
const SAME_CLAMP = 10

/**
 * Where the photo shows the stock of a plate: the front-left corner of the piece of its size
 * (`stockPlace`), or null when it shows none.
 */
export function photoPlace(
  { stock, stockAnchor }: PlateSetup,
  { camera, photos, view, objects, clamps }: BedFindings
): PlanePoint | null {
  if (!stock) return null
  // The photo shows the bed's plane, Z 0: the stock's top is its height above what it lies on.
  const { width, depth } = stock
  const height = stockAnchor[2] + stock.height
  const others = objects.filter(({ kind }) => kind !== "stock")
  const { whole } = heldStock(objects, clamps, view)
  return stockPlace(camera, photos, view, [...whole, ...others], {
    width,
    depth,
    height,
  })
}

/**
 * The commands that bring what is taken from the photo to the project, one step to undo. A
 * plate's stock moves with the design on it, as dragging it does. Each clamp goes to the plate
 * of the piece nearest to it: one clamp on the bed is one fixture. A plate there is keeps its
 * fixtures, and gets no clamp where it has one of the kind (`SAME_CLAMP`). `setup` is the bed new
 * plates are on, and `message` the notice they keep until it is dismissed.
 */
export function photoCommands(
  setup: PlateSetup,
  { added, moved, clamps, found }: PhotoChoice,
  message: string
): WorkspaceCommand[] {
  const pieces = [...moved, ...added].map(({ piece }) => piece)
  const nearest = clamps.map(({ position }) =>
    pieces.reduce(
      (best, piece, index) =>
        distanceTo(piece, position) < distanceTo(pieces[best], position)
          ? index
          : best,
      0
    )
  )
  const clampsOf = (index: number) =>
    clamps.filter((_, at) => nearest[at] === index)
  const has = (plate: Plate, clamp: FixtureInstance) =>
    plate.setup.fixtures.some(
      ({ definition, position }) =>
        definition.id === clamp.definition.id &&
        Math.hypot(
          position[0] - clamp.position[0],
          position[1] - clamp.position[1]
        ) < SAME_CLAMP
    )
  const moves = moved.flatMap(({ plate, place }, index): WorkspaceCommand[] => {
    const [x, y] = plate.setup.stockAnchor
    const plateId = plate.id
    return [
      {
        type: "plate.moveItem",
        plateId,
        item: { kind: "stock" },
        delta: [toMicrometre(place[0] - x), toMicrometre(place[1] - y), 0],
      },
      ...clampsOf(index)
        .filter((clamp) => !has(plate, clamp))
        .map((fixture) => ({ type: "fixture.add", plateId, fixture }) as const),
    ]
  })
  if (!added.length) {
    const first = moved.at(0)
    if (!first) return []
    return [...moves, { type: "plate.select", plateId: first.plate.id }]
  }
  const plates = platesFromPhoto(
    setup,
    added,
    added.map((_, index) => clampsOf(moved.length + index)),
    found,
    message
  )
  return [...moves, { type: "plates.add", plates, select: true }]
}

/**
 * A plate for each piece, on `setup`'s bed and with its other fixtures: its stock where the photo
 * shows it, of a material the photo does not tell, the work origin on its top front-left corner.
 * The setup's fixtures of a definition in `found` give way to the piece's own `clamps`.
 */
function platesFromPhoto(
  setup: PlateSetup,
  taken: readonly TakenPiece[],
  clamps: readonly (readonly FixtureInstance[])[],
  found: ReadonlySet<string>,
  message: string
): Plate[] {
  const kept = setup.fixtures.filter(
    ({ definition }) => !found.has(definition.id)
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
        cutouts: cutouts
          .slice(0, STOCK_CUTOUT_LIMIT)
          .map(({ cutout }) => cutout),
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
      fixtures: [...kept, ...clamps[index]],
    })
    return { ...plate, name, notices: [notice(message)] }
  })
}
