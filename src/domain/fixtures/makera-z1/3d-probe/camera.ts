import { compilePlate } from "../../../compile/compile"
import type { Plate } from "../../../plate/plate"
import type { Tool } from "../../../tools/tool"
import { objectRectangle } from "../../bed-objects"
import type { BedView, BedObject } from "../../bed-objects"
import type { BedPhoto } from "../../bed-photo"
import type { MachineCamera } from "../../fixture-kit"
import type { ClampMatch } from "../../clamp-matching"
import { fixtureSolids } from "../../solids"
import { stockBox } from "../../../plate/bed-conflicts"
import { cornerInward } from "../../../probing/tasks/origin/params"
import { cornerPlan } from "./review"
import { routineOf } from "./blocks"

export type CaptureEvidence = {
  discovery?: {
    blanks: readonly { clipped: boolean; openings: readonly unknown[] }[]
  } | null
  camera: MachineCamera
  photos: readonly BedPhoto[]
  view: BedView
  objects: readonly BedObject[]
  clamps: readonly ClampMatch[]
  at: number
  connection: string
  deviceId: string | null
}
const tolerance = 4
const order = ["front-left", "front-right", "back-right", "back-left"] as const

/** Only a veto and a correspondence check. All four machine starts
 * are derived from the anchored setup, never directly from image pixels.
 * Block the entire expanded footprint including the inter-corner moves. */
export function cameraSurvey(
  plate: Plate,
  plates: readonly Plate[],
  tools: readonly Tool[],
  capture: CaptureEvidence
) {
  const {
    stock,
    stockAnchor: [x, y, z],
    anchors,
  } = plate.setup
  const template = plate.operations.at(0)
  if (
    !template ||
    plate.operations.length !== 1 ||
    template.suppressed ||
    !stock ||
    stock.cutouts?.length ||
    !anchors ||
    anchors.source !== "firmware-config" ||
    capture.deviceId !== plate.setup.deviceId
  )
    return null
  const { source } = template
  if (
    source.kind !== "probing" ||
    source.task !== "origin" ||
    source.params.routine !== "outside-corner" ||
    source.params.placement.kind !== "anchor" ||
    source.params.placement.height !== undefined
  )
    return null
  const { camera, photos, view, objects, clamps } = capture
  if (
    !camera.stops ||
    photos.length < 2 ||
    photos.length !== camera.stops.length ||
    camera.stops.some(
      (s) => !photos.some((p) => Math.abs(p.spindleY - s) < 0.1)
    )
  )
    return null
  const height = z + stock.height
  const { width, depth } = stock
  const [dx, dy] = source.params.distance.map((d) => d / 2)
  if (
    height <= 0 ||
    height > camera.position[2] / 3 ||
    dx < 15 ||
    dy < 15 ||
    dx * 2 >= width ||
    dy * 2 >= depth ||
    source.params.depth >= stock.height - 1
  )
    return null
  const { area, cell, mosaic } = view
  const pad = 15
  const low = [x - dx - pad, y - dy - pad],
    high = [x + width + dx + pad, y + depth + dy + pad]
  const overlaps = (min: readonly number[], max: readonly number[]) =>
    [0, 1].every((i) => min[i] <= high[i] && max[i] >= low[i])
  for (const p of plates) {
    const other = stockBox(p)
    if (other && p.id !== plate.id && overlaps(other.min, other.max))
      return null
    if (fixtureSolids(p.setup.fixtures).some((b) => overlaps(b.min, b.max)))
      return null
  }
  const pixel = (col: number, row: number) => [
    area.min[0] + (col + 0.5) * cell,
    area.max[1] - (row + 0.5) * cell,
  ]
  // Bound unknown obstacle heights with the full lens-to-plane segment.
  // An occluded area remains for the operator to inspect.
  function blocks(col: number, row: number) {
    const [px, py] = pixel(col, row)
    const index = mosaic.photo[row * mosaic.columns + col]
    if (index < 0) return true
    const photo = photos.at(index)
    if (!photo) return true
    const [lx, ly] = camera.position
    const ys = ly + photo.spindleY
    return overlaps(
      [Math.min(px, lx), Math.min(py, ys)],
      [Math.max(px, lx), Math.max(py, ys)]
    )
  }
  let edgeError: [number, number] = [Infinity, Infinity]
  const matches = objects.filter((o) => {
    if (o.kind !== "stock" || !o.cells.length) return false
    const r = objectRectangle(camera, photos, view, o, height)
    const a = (r.angle * Math.PI) / 180
    const w = Math.abs(Math.cos(a)) * r.length + Math.abs(Math.sin(a)) * r.width
    const d = Math.abs(Math.sin(a)) * r.length + Math.abs(Math.cos(a)) * r.width
    const ex = Math.abs(r.centre[0] - x - width / 2) + Math.abs(w - width) / 2
    const ey = Math.abs(r.centre[1] - y - depth / 2) + Math.abs(d - depth) / 2
    const aligned =
      Math.min(Math.abs(r.angle), 90 - Math.abs(r.angle)) <= 2 &&
      ex <= tolerance &&
      ey <= tolerance
    if (aligned) edgeError = [ex, ey]
    return aligned
  })
  if (matches.length !== 1 || !capture.discovery) return null
  const candidateIndex = objects
    .filter((o) => o.kind === "stock" && o.cells.length)
    .indexOf(matches[0])
  const candidate = capture.discovery.blanks.at(candidateIndex)
  if (!candidate || candidate.clipped || candidate.openings.length) return null
  for (const o of objects)
    if (
      o !== matches[0] &&
      o.cells.some((i) =>
        blocks(i % mosaic.columns, Math.floor(i / mosaic.columns))
      )
    )
      return null
  for (const c of clamps) {
    const r = Math.ceil(Math.hypot(c.width, c.length) / 2)
    for (let row = Math.floor(c.y) - r; row <= c.y + r; row++)
      for (let col = Math.floor(c.x) - r; col <= c.x + r; col++) {
        if (
          col < 0 ||
          row < 0 ||
          col >= mosaic.columns ||
          row >= mosaic.rows ||
          blocks(col, row)
        )
          return null
      }
  }
  // Require coverage of the proposed search corridors on the bed plane.
  const c0 = Math.floor((x - dx - tolerance - area.min[0]) / cell),
    c1 = Math.floor((x + width + dx + tolerance - area.min[0]) / cell)
  const r0 = Math.floor((area.max[1] - y - depth - dy - tolerance) / cell),
    r1 = Math.floor((area.max[1] - y + dy + tolerance) / cell)
  if (c0 < 0 || r0 < 0 || c1 >= mosaic.columns || r1 >= mosaic.rows) return null
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      if (mosaic.photo[r * mosaic.columns + c] < 0) return null
  const operations = order.map((corner) => {
    const [ix, iy] = cornerInward(corner)
    const offset: [number, number] = [
      x + (ix > 0 ? dx : width - dx),
      y + (iy > 0 ? dy : depth - dy),
    ]
    return {
      ...template,
      id: "camera-" + corner,
      name: corner,
      source: {
        ...source,
        params: {
          ...source.params,
          corner,
          placement: {
            kind: "anchor" as const,
            anchorId: anchors.anchors[0].id,
            offset,
          },
        },
      },
    }
  })
  // Check a neighbourhood of each start against the matched component
  // projected onto the nominal top. A bounding rectangle alone may bridge
  // a notch or a gap between objects.
  const occupied = new Set<number>()
  for (const index of matches[0].cells) {
    const p = mosaic.photo[index]
    if (p < 0 || p >= photos.length) return null
    const [px, py] = pixel(
      index % mosaic.columns,
      Math.floor(index / mosaic.columns)
    )
    const ratio = height / camera.position[2]
    const tx = px + (camera.position[0] - px) * ratio
    const ty = py + (camera.position[1] + photos[p].spindleY - py) * ratio
    const col = Math.floor((tx - area.min[0]) / cell),
      row = Math.floor((area.max[1] - ty) / cell)
    if (col >= 0 && col < mosaic.columns && row >= 0 && row < mosaic.rows)
      occupied.add(row * mosaic.columns + col)
  }
  for (const operation of operations) {
    const [tx, ty] = operation.source.params.placement.offset
    const col = Math.floor((tx - area.min[0]) / cell),
      row = Math.floor((area.max[1] - ty) / cell)
    const margin = Math.ceil((tolerance + 1) / cell)
    for (let i = -margin; i <= margin; i++)
      for (let j = -margin; j <= margin; j++)
        if (!occupied.has((row + j) * mosaic.columns + col + i)) return null
  }
  const plans = []
  for (const operation of operations) {
    const one = { ...plate, operations: [operation] }
    const plan = cornerPlan(
      one,
      plates,
      tools,
      compilePlate(one, tools).program.source
    )
    if (!plan || plan.diameter > 2) return null
    plans.push(plan)
  }
  const prepared = { ...plate, operations }
  const compiled = compilePlate(prepared, tools)
  const cycles = compiled.program.source
    .split(/\r?\n/)
    .map(routineOf)
    .filter((c) => c !== null)
  if (
    compiled.diagnostics.length ||
    cycles.length !== 4 ||
    cycles.some(
      (c, i) => c.corner !== order[i] || c.routine !== "outside-corner"
    )
  )
    return null
  return {
    plate: prepared,
    compiled,
    report: {
      at: capture.at,
      edgeError,
      stocks: objects.filter((o) => o.kind === "stock").length,
      obstacles:
        objects.filter((o) => o.kind === "fixture").length + clamps.length,
      plans,
    },
  }
}
