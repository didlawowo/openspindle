import { gapBetween } from "../geometry/convex"
import type { Vec2 } from "../geometry/frame"
import { rectCorners } from "../geometry/rect"
import type { BedPicture } from "./bed-photo"
import type { FixtureKit } from "./fixture-kit"

/** A possible slotted clamp in mosaic pixels. Its direction is ambiguous by half a turn. */
export type ClampMatch = {
  /** The kit's fixture it looks like. */
  fixtureId: string
  x: number
  y: number
  cos: number
  sin: number
  length: number
  width: number
  slot: number
  score: number
  aligned: boolean
}

/** When one rail is cropped, check the opposite edge along the slot and
 * across both short ends. A single bright strip could just be the bed rim. */
function croppedSimilarity(
  sample: (along: number, across: number) => number,
  { width, slot, length }: ClampMatch,
  sign: number,
  rail: number
) {
  let edge = 0
  let supported = 0
  let contrast = 0
  for (let i = -6; i <= 6; i++) {
    const u = (i * slot) / 12
    const centre = sample(u, 0)
    const inner = sample(u, -sign * rail)
    if (centre < 0 || inner < 0) continue
    const beyond = sample(u, -sign * width * 0.62)
    if (beyond === -1 || (beyond >= 0 && Math.abs(beyond - inner) > 24)) edge++
    const gap = inner - centre
    if (gap > 12) supported++
    contrast += Math.max(0, Math.min(1, gap / 50))
  }
  if (edge < 7 || supported < 6) return 0
  let weakest = 1
  let capsVisible = 0
  for (const direction of [-1, 1]) {
    let strength = 0
    const inside = sample(direction * length * 0.42, -sign * 0.36 * width)
    const outside = sample(direction * length * 0.42, -sign * 0.7 * width)
    if (
      inside < 0 ||
      outside === -2 ||
      (outside >= 0 && Math.abs(inside - outside) < 15)
    )
      return 0
    const cap = sample(direction * length * 0.46, 0)
    const innerSlot = sample(direction * slot * 0.38, 0)
    if (innerSlot >= 0 && cap - innerSlot > 12) capsVisible++
    for (const depth of [0, 0.12, 0.25, 0.38]) {
      const v = -sign * width * depth
      const a = sample(direction * length * 0.47, v)
      const b = sample(direction * length * 0.56, v)
      if (a >= 0 && b >= 0) strength += Math.min(1, Math.abs(a - b) / 45)
    }
    weakest = Math.min(weakest, strength / 4)
  }
  if (!capsVisible || weakest < 0.5) return 0
  return (contrast + edge) / 52 + weakest * 0.4
}

/** Compare a centred slot and its two rails at regular stations. A screw, damage or
 * reflection may obscure part of the slot, so each station has a bounded vote. */
function similarity(
  light: Int16Array,
  columns: number,
  rows: number,
  match: ClampMatch
) {
  const { x, y, cos, sin, width, slot, length } = match
  const rail = width * 0.32
  const sample = (u: number, v: number) => {
    const col = Math.round(x + u * cos - v * sin)
    const row = Math.round(y + u * sin + v * cos)
    if (col < 0 || row < 0 || col >= columns || row >= rows) return -2
    return light[row * columns + col]
  }
  for (const sign of [-1, 1]) {
    if (
      sample(0, sign * rail) === -2 &&
      sample(slot / 2, sign * rail) === -2 &&
      sample(-slot / 2, sign * rail) === -2
    )
      return croppedSimilarity(sample, match, sign, rail)
  }
  // Thirteen samples include both rounded ends. At least five must see both
  // rails, and two near the middle must see the slot.
  let contrast = 0
  let sides = 0
  let support = 0
  let visible = 0
  let centred = 0
  let paired = 0
  for (let i = -6; i <= 6; i++) {
    if (paired + (7 - i) < 5) return 0
    const u = (i * slot) / 12
    const centre = sample(u, 0)
    const a = sample(u, -rail)
    const b = sample(u, rail)
    if (centre < 0 || (a < 0 && b < 0)) continue
    visible++
    const left = Math.min(a, sample(u, -width * 0.23))
    const right = Math.min(b, sample(u, width * 0.23))
    const delta =
      (a < 0 || b < 0 ? Math.max(left, right) * 0.9 : Math.min(left, right)) -
      centre
    if (delta >= 12) {
      if (a >= 0 && b >= 0) paired++
      support++
      if (Math.abs(i) <= 2) centred++
    }
    contrast += Math.max(0, Math.min(1, delta / 40))
    for (const sign of [-1, 1]) {
      const outside = sample(u, sign * width * 0.6)
      const inside = sign < 0 ? a : b
      if (inside >= 0 && outside >= 0 && Math.abs(inside - outside) > 20)
        sides++
    }
  }
  if (paired < 5 || centred < 2 || support < visible * 0.6) return 0
  // A continuous dark line without a bright end is often a stock edge.
  let caps = 0
  let obscured = 0
  for (const sign of [-1, 1]) {
    const end = sample(sign * length * 0.46, 0)
    const centre = sample(sign * slot * 0.4, 0)
    if (end === -1) obscured++
    if (centre >= 0 && end - centre > 15) caps++
  }
  if (!caps) return 0
  return (
    (contrast + 0.25 * sides + caps) / (Math.max(9, visible) * 1.5 + 2) -
    obscured * 0.08
  )
}

/** The share of two footprints' sides within which they overlap: less is their places' error. */
const OVERLAP = 0.7

/** A footprint's corners in the picture, its sides scaled by `share`. */
function footprintCorners(match: ClampMatch, share: number): Vec2[] {
  const { x, y, cos, sin } = match
  const u = (match.length * share) / 2
  const v = (match.width * share) / 2
  return rectCorners({ min: [-u, -v], max: [u, v] }).map(([along, across]) => [
    x + along * cos - across * sin,
    y + along * sin + across * cos,
  ])
}

/** Whether two footprints lie over each other, which two clamps on a bed cannot. */
const overlaps = (a: ClampMatch, b: ClampMatch) =>
  gapBetween(footprintCorners(a, OVERLAP), footprintCorners(b, OVERLAP)) < 0

/** Search the photo independently of connected components: a clamp may disappear
 * into metal of the same colour, or be split into several disconnected patches. */
export function clampMatches(
  picture: BedPicture,
  kit: FixtureKit,
  cell: number
) {
  const { pixels, columns, rows } = picture
  // Neutral metal only. Keep occlusion (-1) distinct from a cropped sample (-2).
  const light = new Int16Array(columns * rows)
  for (let i = 0; i < light.length; i++) {
    const offset = i * 4
    const r = pixels[offset]
    const g = pixels[offset + 1]
    const b = pixels[offset + 2]
    const neutral = Math.min(r, g, b) >= Math.max(r, g, b) * 0.82
    light[i] = pixels[offset + 3] && neutral ? Math.round((r + g + b) / 3) : -1
  }
  const candidates: ClampMatch[] = []
  for (const { fixture } of kit.fixtures) {
    if (fixture.kind !== "clamp") continue
    const { min, max } = fixture.model.bounds
    const ends = fixture.mountPoints
      .filter((p) => p.feature === "slot")
      .map((p) => p.position)
    if (
      ends.length < 2 ||
      ends.some(
        ([x, y]) => y !== (min[1] + max[1]) / 2 || x < min[0] || x > max[0]
      )
    )
      continue
    const xs = ends.map(([x]) => x)
    const slot = (Math.max(...xs) - Math.min(...xs)) / cell
    const length = (max[0] - min[0]) / cell
    const width = (max[1] - min[1]) / cell
    if (Math.min(...xs) + Math.max(...xs) !== min[0] + max[0]) continue
    if (slot <= 0 || length <= width || width <= 0) continue
    const step = Math.max(1, Math.round(width / 10))
    for (let angle = 0; angle < 180; angle += 5) {
      const cos = Math.cos((angle * Math.PI) / 180)
      const sin = Math.sin((angle * Math.PI) / 180)
      for (let y = 0; y < rows; y += step)
        for (let x = 0; x < columns; x += step) {
          const match = {
            fixtureId: fixture.id,
            x,
            y,
            cos,
            sin,
            length,
            width,
            slot,
            score: 0,
            aligned: false,
          }
          match.score = similarity(light, columns, rows, match)
          if (match.score < 0.42) continue
          // Hole alignment is a weak prior. The bed plane projection displaces
          // elevated parts and a threaded hole may be covered by the bed insert.
          match.aligned = kit.clampHoles.some(([hx, hy]) => {
            const dx = (hx - picture.area.min[0]) / cell - 0.5 - x
            const dy = (picture.area.max[1] - hy) / cell - 0.5 - y
            const beyond = Math.max(0, Math.abs(dx * cos + dy * sin) - slot / 2)
            return Math.hypot(beyond, dy * cos - dx * sin) <= width / 4
          })
          if (match.aligned) match.score += 0.05
          candidates.push(match)
        }
    }
  }
  // One response per footprint, strongest first, with no assumed clamp count.
  const kept: ClampMatch[] = []
  for (const match of candidates.sort((a, b) => b.score - a.score)) {
    const repeated = kept.some((m) => {
      const dx = match.x - m.x
      const dy = match.y - m.y
      return (
        Math.abs(dx * m.cos + dy * m.sin) < m.length * 0.75 &&
        Math.abs(dy * m.cos - dx * m.sin) < m.width * 0.8
      )
    })
    if (!repeated && !kept.some((m) => overlaps(match, m))) kept.push(match)
  }
  return kept
}

/** Rasterize the full footprint, including the slot. These outlines are visual
 * hypotheses only and never become machine commands. */
export function clampFootprints(
  { columns, rows }: Pick<BedPicture, "columns" | "rows">,
  matches: readonly ClampMatch[],
  cellSize: number
) {
  const mask = new Uint8Array(columns * rows)
  const stroke = Math.max(1, 1 / cellSize)
  for (const { x, y, length, width, cos, sin, slot, aligned } of matches) {
    const rx = (length * Math.abs(cos) + width * Math.abs(sin)) / 2
    const ry = (length * Math.abs(sin) + width * Math.abs(cos)) / 2
    const partial =
      x - rx < -0.5 ||
      y - ry < -0.5 ||
      x + rx > columns - 0.5 ||
      y + ry > rows - 0.5
    for (
      let row = Math.max(0, Math.ceil(y - ry));
      row <= Math.min(rows - 1, y + ry);
      row++
    ) {
      for (
        let col = Math.max(0, Math.ceil(x - rx));
        col <= Math.min(columns - 1, x + rx);
        col++
      ) {
        const along = Math.abs((col - x) * cos + (row - y) * sin)
        const across = Math.abs((row - y) * cos - (col - x) * sin)
        const inset = Math.min(length / 2 - along, width / 2 - across)
        if (inset < 0) continue
        const dash =
          (!partial && aligned) ||
          Math.floor((along + across) / (stroke * 3)) % 2 === 0
        const mark =
          (inset < stroke && dash) ||
          (along <= slot / 2 && across <= stroke / 2)
        const i = row * columns + col
        mask[i] = Math.max(mask[i], mark ? 2 : 1)
      }
    }
  }
  return mask
}
