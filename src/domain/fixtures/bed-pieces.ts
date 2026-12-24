import type { StockCutout } from "../stock/stock"
import {
  boundingSides,
  components,
  objectRectangle,
  opened,
} from "./bed-objects"
import type { BedObject, BedView } from "./bed-objects"
import type { BedPhoto, BedPicture, PlanePoint } from "./bed-photo"
import { clampFootprints } from "./clamp-matching"
import type { ClampMatch } from "./clamp-matching"
import { fixtureInstance } from "./definitions"
import type { FixtureDefinition, FixtureInstance } from "./definitions"
import type { MachineCamera } from "./fixture-kit"

/*
 * What the bed's photo proposes to put on plates: the pieces of stock with a size of their own,
 * the material missing from them, and the slotted clamps. All of it is read off the photo, to
 * within a few millimetres: a place to start probing from, never a measurement.
 */

/** What is found on the bed, and what looks at it. */
export type BedFindings = {
  readonly camera: MachineCamera
  readonly photos: readonly BedPhoto[]
  readonly view: BedView
  readonly objects: readonly BedObject[]
  /** The openings of each piece of stock among the objects (`pieceOpenings`). */
  readonly openings: readonly (readonly BedObject[])[]
  readonly clamps: readonly ClampMatch[]
}

/** The least opening proposed, in mm²: a smaller one is a mark, a screw hole or glare. */
const OPENING_AREA = 100
/** Bridges narrower than twice this, in mm, are cut between dark patches of a piece. */
const OPENING_SPECK = 1.5
/** The share of its piece's brightness under which a patch shows the bed through the piece. */
const DARK = 0.74
/** The radius, in mm, a piece's cells must fill once the clamps are taken off: less is a clamp's rim. */
const CLAMP_RIM = 5
/** The least width, in mm, of a piece's part covered by another one to be a cut-out of it. */
const LEAST_NOTCH = 5
/** How much wider, in mm, that cut-out is than the other piece: the two do not touch. */
const NOTCH_GAP = 1

const isStock = ({ kind }: BedObject) => kind === "stock"

/**
 * The openings of each piece of stock among `objects`, in their order: patches darker than the
 * piece it surrounds on every side, clamps left out. `plane` is the photos' view of the bed's
 * plane, whose cells the objects' are. A dark mark on a piece looks the same, and a pocket whose
 * floor is as bright as its top is not seen.
 */
export function pieceOpenings(
  plane: BedPicture,
  objects: readonly BedObject[],
  clamps: readonly ClampMatch[],
  cell: number
): BedObject[][] {
  const { columns, pixels } = plane
  const light = (index: number) =>
    (pixels[index * 4] + pixels[index * 4 + 1] + pixels[index * 4 + 2]) / 3
  const clamped = clampFootprints(plane, clamps, cell)
  const pieces = objects.filter(isStock)
  const owner = new Int16Array(columns * plane.rows).fill(-1)
  pieces.forEach(({ cells }, piece) => {
    for (const index of cells) owner[index] = piece
  })
  return pieces.map(({ cells }, piece) => {
    const lights = Float32Array.from(cells, light).sort()
    const dark = lights[Math.floor(lights.length / 2)] * DARK
    let [left, right, top, bottom] = [Infinity, 0, Infinity, 0]
    for (const index of cells) {
      left = Math.min(left, index % columns)
      right = Math.max(right, index % columns)
      top = Math.min(top, Math.floor(index / columns))
      bottom = Math.max(bottom, Math.floor(index / columns))
    }
    const grid = { columns: right - left + 1, rows: bottom - top + 1 }
    const indexAt = (at: number) =>
      (top + Math.floor(at / grid.columns)) * columns +
      left +
      (at % grid.columns)
    const mask = new Uint8Array(grid.columns * grid.rows)
    for (let at = 0; at < mask.length; at++) {
      const index = indexAt(at)
      const others = owner[index] >= 0 && owner[index] !== piece
      const seen = pixels[index * 4 + 3] > 0
      if (seen && !others && !clamped[index] && light(index) < dark)
        mask[at] = 1
    }
    const onEdge = (at: number) => {
      const column = at % grid.columns
      const row = Math.floor(at / grid.columns)
      return (
        column === 0 ||
        row === 0 ||
        column === grid.columns - 1 ||
        row === grid.rows - 1
      )
    }
    return components(opened(mask, grid, OPENING_SPECK / cell), grid)
      .filter(
        (group) =>
          group.length * cell * cell >= OPENING_AREA && !group.some(onEdge)
      )
      .map((group): BedObject => ({
        kind: "stock",
        cells: group.map(indexAt),
      }))
  })
}

/** Material missing from a piece; `key` names it whatever thickness the piece is given. */
export type BedCutout = { readonly key: string; readonly cutout: StockCutout }

/** A piece of stock the photo proposes, in bed millimetres. */
export type BedPiece = {
  /** Its front-left corner. */
  readonly corner: PlanePoint
  readonly width: number
  readonly depth: number
  /** Whether it lies along the bed's axes, as a plate's stock does. */
  readonly square: boolean
  /** Whether the photos end on it, so that it may be longer than it is seen. */
  readonly cropped: boolean
  /** Its openings, then where another piece takes its place: through-cutouts of its stock. */
  readonly cutouts: readonly BedCutout[]
}

type Box = { readonly min: PlanePoint; readonly max: PlanePoint }

const overlap = (a: Box, b: Box): Box => ({
  min: [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1])],
  max: [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1])],
})

const sides = ({ min, max }: Box) => [max[0] - min[0], max[1] - min[1]] as const

/** Whether an object reaches the photos' edge, or a part of the bed no photo shows. */
function isCropped({ cells }: BedObject, { mosaic }: BedView) {
  const { columns, rows, photo } = mosaic
  return cells.some((cell) => {
    const column = cell % columns
    const row = Math.floor(cell / columns)
    if (column < 1 || row < 1 || column >= columns - 1 || row >= rows - 1)
      return true
    return [cell - 1, cell + 1, cell - columns, cell + columns].some(
      (beside) => photo[beside] < 0
    )
  })
}

/**
 * The pieces of stock among `objects` as the clamps hold them, in their order: `stock` without
 * the clamps' footprints, as a clamp may look like the piece it holds, and `whole` with what a
 * clamp or another piece hides within its reach. Hidden is not missing: a rectangle's edge is
 * moved in where little of it is filled, which a clamp over it, more so one lying askew, would do.
 */
export function heldStock(
  objects: readonly BedObject[],
  clamps: readonly ClampMatch[],
  view: BedView
): { readonly stock: BedObject[]; readonly whole: BedObject[] } {
  const { mosaic, cell: size } = view
  const { columns } = mosaic
  const clamped = clampFootprints(mosaic, clamps, size)
  const stock = objects.filter(isStock).map((object): BedObject => {
    if (!clamps.length) return object
    const mask = new Uint8Array(clamped.length)
    for (const cell of object.cells) mask[cell] = clamped[cell] ? 0 : 1
    const kept = opened(mask, mosaic, CLAMP_RIM / size)
    const cells = object.cells.filter((cell) => kept[cell])
    return cells.length ? { ...object, cells } : object
  })
  const hiding = Uint8Array.from(clamped, (on) => (on ? 1 : 0))
  for (const { cells } of stock) for (const cell of cells) hiding[cell] = 1
  const whole = stock.map((object): BedObject => {
    const cells = new Set(object.cells)
    let [left, right, top, bottom] = [Infinity, 0, Infinity, 0]
    for (const cell of object.cells) {
      left = Math.min(left, cell % columns)
      right = Math.max(right, cell % columns)
      top = Math.min(top, Math.floor(cell / columns))
      bottom = Math.max(bottom, Math.floor(cell / columns))
    }
    for (let row = top; row <= bottom; row++)
      for (let column = left; column <= right; column++)
        if (hiding[row * columns + column]) cells.add(row * columns + column)
    return { ...object, cells: Uint32Array.from(cells) }
  })
  return { stock, whole }
}

/**
 * The pieces of stock found on the bed, in their order among its objects. `tops` is how high
 * each one's top stands above the bed's plane: the photo shows a top farther from the camera
 * than it is, so a piece's place and size follow from it. Lengths are rounded to the view's
 * cells, as finer ones would not be the photo's. Where two pieces' rectangles share a place, the
 * one that shows least there has a cut-out for the other. What clamps hide is
 * told by `heldStock`.
 */
export function bedPieces(
  { camera, photos, view, objects, openings, clamps }: BedFindings,
  tops: readonly number[]
): BedPiece[] {
  const round = (value: number) => Math.round(value / view.cell) * view.cell
  const boxOf = (object: BedObject, top: number) => {
    const rectangle = objectRectangle(camera, photos, view, object, top)
    const { alongX, alongY, square } = boundingSides(rectangle)
    const [x, y] = rectangle.centre
    const min: PlanePoint = [round(x - alongX / 2), round(y - alongY / 2)]
    const max: PlanePoint = [round(x + alongX / 2), round(y + alongY / 2)]
    return { min, max, square }
  }
  const { stock, whole } = heldStock(objects, clamps, view)
  const boxes = whole.map((object, index) => boxOf(object, tops[index] ?? 0))
  /** How many of a piece's cells the photos show in a box. */
  const shown = ({ cells }: BedObject, { min, max }: Box) =>
    cells.reduce((count, cell) => {
      const { columns } = view.mosaic
      const x = view.area.min[0] + ((cell % columns) + 0.5) * view.cell
      const y =
        view.area.max[1] - (Math.floor(cell / columns) + 0.5) * view.cell
      const inside = x > min[0] && x < max[0] && y > min[1] && y < max[1]
      return inside ? count + 1 : count
    }, 0)
  return stock.map((object, index) => {
    const box = boxes[index]
    const [width, depth] = sides(box)
    const taken = boxes.flatMap((other, at) => {
      if (at === index) return []
      const shared = overlap(box, other)
      if (Math.min(...sides(shared)) < LEAST_NOTCH) return []
      if (shown(object, shared) >= shown(stock[at], shared)) return []
      const { min, max } = other
      const cut: Box = {
        min: [min[0] - NOTCH_GAP, min[1] - NOTCH_GAP],
        max: [max[0] + NOTCH_GAP, max[1] + NOTCH_GAP],
      }
      return [{ key: `piece-${at}`, cut: overlap(box, cut) }]
    })
    const cutouts = [
      ...(openings.at(index) ?? []).map((opening, at) => ({
        key: `opening-${at}`,
        cut: overlap(box, boxOf(opening, tops[index] ?? 0)),
      })),
      ...taken,
    ].flatMap(({ key, cut }): BedCutout[] => {
      const [cutWidth, cutDepth] = sides(cut)
      if (cutWidth <= 0 || cutDepth <= 0) return []
      return [
        {
          key,
          cutout: {
            x: cut.min[0] - box.min[0],
            y: cut.min[1] - box.min[1],
            width: cutWidth,
            depth: cutDepth,
          },
        },
      ]
    })
    return {
      corner: box.min,
      width,
      depth,
      square: box.square,
      cropped: isCropped(object, view),
      cutouts,
    }
  })
}

/** A clamp found on the bed: the fixture it is, and where the photo shows it. */
export type BedClamp = {
  readonly fixture: FixtureInstance
  readonly match: ClampMatch
}

/**
 * The slotted clamps found on the bed as fixtures of `definitions`, resting on the bed: each
 * where its footprint is, brought back for its height as stock is. The photo does not tell a
 * clamp's two ends apart, so it may be half a turn off. A clamp whose definition is not among
 * them is left out.
 */
export function bedClamps(
  { camera, photos, view, clamps }: BedFindings,
  definitions: readonly FixtureDefinition[]
): BedClamp[] {
  const round = (value: number) => Math.round(value / view.cell) * view.cell
  return clamps.flatMap((match): BedClamp[] => {
    const { fixtureId, x, y, cos, sin } = match
    const definition = definitions.find(({ id }) => id === fixtureId)
    if (!definition?.model) return []
    const { min, max } = definition.model.bounds
    const seenX = view.area.min[0] + (x + 0.5) * view.cell
    const seenY = view.area.max[1] - (y + 0.5) * view.cell
    const photo = photos.at(view.mosaic.photo[y * view.mosaic.columns + x])
    const share = max[2] / camera.position[2]
    const lensY = camera.position[1] + (photo?.spindleY ?? seenY)
    const middleX = seenX + (camera.position[0] - seenX) * share
    const middleY = seenY + (lensY - seenY) * share
    // The picture's rows run toward the front, so its angles turn the other way on the bed.
    const angle = Math.atan2(-sin, cos)
    const [offX, offY] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]
    const originX = middleX - offX * Math.cos(angle) + offY * Math.sin(angle)
    const originY = middleY - offX * Math.sin(angle) - offY * Math.cos(angle)
    return [
      {
        match,
        fixture: {
          ...fixtureInstance(definition),
          fromPhoto: true,
          position: [
            round(originX),
            round(originY),
            definition.defaultPosition[2],
          ],
          rotation: [0, 0, Math.round((angle * 180) / Math.PI) + 0],
        },
      },
    ]
  })
}

/** A clamp turned end for end where it lies: its other end is the one the photo cannot tell. */
export function endForEnd(clamp: FixtureInstance): FixtureInstance {
  const bounds = clamp.definition.model?.bounds
  if (!bounds) return clamp
  const { min, max } = bounds
  const [x, y, z] = clamp.position
  const [rx, ry, rz] = clamp.rotation
  const angle = (rz * Math.PI) / 180
  // The footprint's middle stays, so the origin goes to the other side of it.
  const [offX, offY] = [min[0] + max[0], min[1] + max[1]]
  return {
    ...clamp,
    position: [
      x + offX * Math.cos(angle) - offY * Math.sin(angle),
      y + offX * Math.sin(angle) + offY * Math.cos(angle),
      z,
    ],
    rotation: [rx, ry, rz > 0 ? rz - 180 : rz + 180],
  }
}
