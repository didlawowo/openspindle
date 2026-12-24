import { parallax } from "./bed-parallax"
import type { BedPhoto, PhotoPixels } from "./bed-photo"
import type { MachineCamera } from "./fixture-kit"
import { components } from "./bed-objects"
import type { BedView, BedObject } from "./bed-objects"
import type { ClampMatch } from "./clamp-matching"

type XY = [number, number]

/** Read the original plane pixels, before marks inside stock were filled
 * for rectangle fitting. A contrasting island can also be print or glare.
 * These are projected observations, never tool positions or clearances. */
export function discoverBed(
  view: BedView,
  objects: readonly BedObject[],
  clamps: readonly ClampMatch[],
  pixels: Uint8ClampedArray,
  camera: MachineCamera,
  photos: readonly BedPhoto[],
  pictures: readonly PhotoPixels[]
) {
  const lens = camera.position
  const estimate = parallax(camera, photos, pictures)
  const {
    cell,
    area,
    mosaic: { columns, rows, photo },
  } = view
  const box = (left: number, top: number, right: number, bottom: number) => ({
    min: [area.min[0] + left * cell, area.max[1] - bottom * cell] as XY,
    max: [area.min[0] + right * cell, area.max[1] - top * cell] as XY,
  })
  function projected(left: number, top: number, right: number, bottom: number) {
    const b = box(left, top, right, bottom)
    const yAt = (row: number) =>
      lens[1] +
      (photos[photo[row * columns + Math.floor((left + right) / 2)]]
        ?.spindleY ?? 0)
    return { ...b, lensY: [yAt(bottom - 1), yAt(top)] as XY }
  }
  function bounds(cells: Uint32Array, stride: number) {
    let left = stride,
      top = rows,
      right = 0,
      bottom = 0
    for (const i of cells) {
      const x = i % stride,
        y = Math.floor(i / stride)
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
    }
    return { left, top, right, bottom }
  }
  const obstacles = clamps.map((c) => {
    const r = Math.ceil(Math.hypot(c.width, c.length) / 2)
    return box(c.x - r, c.y - r, c.x + r, c.y + r)
  })
  const blanks = []
  let remaining = 64
  for (const object of objects) {
    const { cells } = object
    if (!cells.length) continue
    const { left, top, right, bottom } = bounds(cells, columns)
    const outer = projected(left, top, right, bottom)
    if (object.kind === "fixture") {
      obstacles.push(outer)
      continue
    }
    if (blanks.length >= 32 || obstacles.length > 64) return null
    const w = right - left,
      h = bottom - top
    const channel = (i: number, k: number) => pixels[4 * i + k]
    const median = [0, 1, 2].map((k) => {
      const histogram = new Uint32Array(256)
      for (const i of cells) histogram[channel(i, k)]++
      let count = 0
      return histogram.findIndex((n) => (count += n) >= cells.length / 2)
    })
    const mask = new Uint8Array(w * h)
    let clipped =
      Math.min(left, top, columns - right, rows - bottom) * cell <= 2
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const index = (top + j) * columns + left + i
        if (photo[index] < 0 || !channel(index, 3)) clipped = true
        if (median.some((value, k) => Math.abs(channel(index, k) - value) > 48))
          mask[j * w + i] = 1
      }
    const openings = []
    if (!clipped)
      for (const group of components(mask, { columns: w, rows: h })) {
        if (group.length * cell * cell < 16) continue
        const b = bounds(group, w)
        if (!b.left || !b.top || b.right === w || b.bottom === h) continue
        if (--remaining < 0) return null
        openings.push(
          projected(left + b.left, top + b.top, left + b.right, top + b.bottom)
        )
      }
    const opticalZ = clipped ? undefined : estimate(outer, median)
    blanks.push({
      ...outer,
      ...(opticalZ ? { opticalZ } : {}),
      id: blanks.length + 1,
      clipped,
      openings,
    })
  }
  return obstacles.length > 64
    ? null
    : { blanks, obstacles, lens: [lens[0], lens[2]] as XY }
}
