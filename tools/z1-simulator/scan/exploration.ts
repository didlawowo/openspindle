import { model } from "./reconstruct.ts"
import type { BedDiscovery } from "../../../src/platform/contract/probe-review.ts"
import type { Sample } from "./bench.ts"
import { field } from "./bench.ts"
import { profile } from "./scenes.ts"
import { blockage } from "../../../src/domain/probing/tasks/scan/geometry.ts"
import type {
  Pose,
  Box,
} from "../../../src/domain/probing/tasks/scan/geometry.ts"

// Virtual bench assumptions only. Neither machine calibration nor travel limits.
const ceiling = 10
const margin = 4 + profile.radius
type XY = [number, number]
type Rect = { min: XY; max: XY }
type Image = Rect & { lensY: XY }
type Blank = BedDiscovery["blanks"][number]

function project(d: BedDiscovery, b: Image, z: number): Rect {
  const share = z / d.lens[1]
  const edge = (p: XY, i: number): XY => [
    p[0] + (d.lens[0] - p[0]) * share,
    p[1] + (b.lensY[i] - p[1]) * share,
  ]
  return { min: edge(b.min, 0), max: edge(b.max, 1) }
}
function bounds(
  d: BedDiscovery,
  b: Image,
  inside: boolean,
  range: XY = [0, ceiling]
): Rect {
  const high = project(d, b, range[1])
  const low = project(d, b, range[0])
  const lo = inside ? Math.max : Math.min
  const hi = inside ? Math.min : Math.max
  return {
    min: [lo(low.min[0], high.min[0]), lo(low.min[1], high.min[1])],
    max: [hi(low.max[0], high.max[0]), hi(low.max[1], high.max[1])],
  }
}

function inner(p: XY, b: Rect) {
  return Math.min(
    p[0] - b.min[0],
    p[1] - b.min[1],
    b.max[0] - p[0],
    b.max[1] - p[1]
  )
}
function valid(b: Rect) {
  return [0, 1].every(
    (i) => b.min[i] >= -250 && b.max[i] <= 350 && b.min[i] < b.max[i]
  )
}

function routeCheck(d: BedDiscovery) {
  const obstacles: Box[] = d.obstacles.map((b) => ({
    name: "Unknown obstacle",
    min: [b.min[0] - margin, b.min[1] - margin, 0],
    max: [b.max[0] + margin, b.max[1] + margin, profile.travel.max[2]],
  }))
  // Obstacles have unknown height. Test transfers as well as vertical sweeps.
  function clear(from: Pose, p: XY) {
    const above: Pose = [...p, profile.start[2]]
    const bottom: Pose = [...p, profile.travel.min[2]]
    return (
      !blockage({ from, to: above, kind: "transfer" }, profile, obstacles) &&
      !blockage(
        { from: above, to: bottom, kind: "search" },
        profile,
        obstacles
      ) &&
      !blockage(
        { from: bottom, to: above, kind: "withdraw" },
        profile,
        obstacles
      )
    )
  }
  return clear
}

/** Maximise the worst distance to edges over the simulated height interval.
 * A bounding rectangle does not prove a continuous surface. Never emit commands. */
export function preview(d: BedDiscovery) {
  if (
    d.lens[1] <= ceiling ||
    new Set(d.blanks.map((b) => b.id)).size !== d.blanks.length ||
    ![
      ...d.obstacles,
      ...d.blanks,
      ...d.blanks.flatMap((b) => b.openings),
    ].every(valid)
  )
    throw Error("Invalid observation")
  const regions = d.blanks.map((b) => bounds(d, b, false))
  let pose = profile.start
  const clear = routeCheck(d)
  function choose(b: Blank, index: number) {
    const points: XY[] = []
    if (b.clipped) return { id: b.id, points, reason: "clipped" }
    // Only the candidate and its own cutouts share this height estimate.
    // Neighbours retain the full virtual uncertainty interval.
    const range: XY = b.opticalZ
      ? [Math.max(0, b.opticalZ[0]), Math.min(ceiling, b.opticalZ[1])]
      : [0, ceiling]
    if (
      !(range[1] > range[0]) ||
      (b.opticalZ && b.opticalZ[1] - b.opticalZ[0] < 3)
    )
      return { id: b.id, points, reason: "invalid optical interval" }
    const target = bounds(d, b, true, range)
    const avoid = regions
      .filter((_, k) => k !== index)
      .concat(
        b.openings.map((o) => bounds(d, o, false, range)),
        d.obstacles
      )
    let from = pose
    for (let n = 0; n < 2; n++) {
      let best: XY | undefined
      let score = margin
      for (
        let x = Math.ceil(Math.max(field.min, target.min[0]));
        x <= Math.min(field.max, target.max[0]);
        x++
      )
        for (
          let y = Math.ceil(Math.max(field.min, target.min[1]));
          y <= Math.min(field.max, target.max[1]);
          y++
        ) {
          const p: XY = [x, y]
          let gap = inner(p, target)
          if (gap <= score) continue
          for (const r of avoid) gap = Math.min(gap, -inner(p, r))
          if (
            gap <= score ||
            points.some((q) => Math.hypot(q[0] - x, q[1] - y) < 12) ||
            !clear(from, p)
          )
            continue
          best = p
          score = gap
        }
      if (!best)
        return {
          id: b.id,
          points: [],
          reason: "insufficient separation or obstructed route",
        }
      points.push(best)
      from = [...best, profile.start[2]]
    }
    pose = from
    return { id: b.id, points, range, reason: null }
  }
  return {
    virtualHeightLimit: ceiling,
    margin,
    candidates: d.blanks.map(choose),
  }
}

type Depth = {
  opening: number
  kind: "through" | "blind" | "unresolved"
  depth: number | null
}
type Measurement = { id: number; height: number; features: Depth[] }

/** Runs exclusively on the synthetic bench. The second pass is conditional
 * on two consistent top returns. No real-device transport or program. */
export function explore(
  d: BedDiscovery,
  read: (x: number, y: number) => Sample
) {
  const plan = preview(d)
  const clear = routeCheck(d)
  let from = profile.start
  const samples: Sample[] = []
  const measured: Measurement[] = []
  const stop = (reason: string) => ({
    status: "stopped",
    reason,
    samples,
    plan,
    measured: [],
    modeled: [],
    glb: undefined,
  })
  function touch(p: XY) {
    const hit = read(...p)
    samples.push(hit)
    from = [...p, profile.start[2]]
    return hit
  }
  for (const c of plan.candidates) {
    if (c.reason) continue
    const a = touch(c.points[0])
    if (a.kind !== "contact") return stop(a.reason)
    if (!(a.height > 0 && a.height <= ceiling)) return stop("Unexpected top")
    if (!c.range || a.height < c.range[0] || a.height > c.range[1])
      return stop("Optical height mismatch")
    const b = touch(c.points[1])
    if (b.kind !== "contact") return stop(b.reason)
    if (!(
      b.height > 0 &&
      b.height <= ceiling &&
      b.height >= c.range[0] &&
      b.height <= c.range[1] &&
      Math.abs(a.height - b.height) <= 0.05
    ))
      return stop("Inconsistent top")
    measured.push({ id: c.id, height: (a.height + b.height) / 2, features: [] })
  }
  for (const m of measured) {
    const blank = d.blanks.find((b) => b.id === m.id)!
    const outer = project(d, blank, m.height)
    for (const [i, o] of blank.openings.entries()) {
      const r = project(d, o, m.height)
      const midpoint: XY = [
        (r.min[0] + r.max[0]) / 2,
        (r.min[1] + r.max[1]) / 2,
      ]
      const unknown: Depth = { opening: i + 1, kind: "unresolved", depth: null }
      m.features.push(unknown)
      if (!valid(r)) continue
      const axis = r.max[0] - r.min[0] >= r.max[1] - r.min[1] ? 0 : 1
      const a: XY = [...midpoint],
        b: XY = [...midpoint]
      a[axis] -= 3
      b[axis] += 3
      const blocked = (p: XY) =>
        inner(p, r) <= margin ||
        inner(p, outer) <= margin ||
        p.some((v) => v < field.min || v > field.max) ||
        d.blanks.some(
          (other) =>
            other !== blank && inner(p, bounds(d, other, false)) >= -margin
        ) ||
        blank.openings.some(
          (other) =>
            other !== o && inner(p, project(d, other, m.height)) >= -margin
        )
      // Check both sweeps before the first descent. A single low reading
      // is insufficient to classify a pocket or a through opening.
      if (
        blocked(a) ||
        blocked(b) ||
        !clear(from, a) ||
        !clear([...a, profile.start[2]], b)
      )
        continue
      const first = touch(a)
      if (first.kind !== "contact") return stop(first.reason)
      if (!(first.height >= 0 && first.height <= m.height + 0.05))
        return stop("Unexpected interior height")
      const hit = touch(b)
      if (hit.kind !== "contact") return stop(hit.reason)
      if (
        !(
          hit.height >= 0 &&
          hit.height <= m.height + 0.05 &&
          Math.abs(first.height - hit.height) <= 0.05
        ) ||
        (first.height === 0) !== (hit.height === 0)
      )
        return stop("Inconsistent floor")
      const floor = (first.height + hit.height) / 2
      if (m.height - floor <= 0.05) continue
      unknown.depth = m.height - floor
      unknown.kind = floor === 0 ? "through" : "blind"
    }
  }
  const display = projectedModel(d, measured)
  let status = "complete"
  if (!measured.length) status = "blocked"
  else if (display.modeled.length !== plan.candidates.length) status = "partial"
  return {
    status,
    ...display,
    samples,
    measured,
    plan,
  }
}

/** One millimetre display cells. This is a hypothesis from projected
 * rectangles and sparse Z samples, never a dense measurement. */
function projectedModel(d: BedDiscovery, measured: Measurement[]) {
  const clusters = []
  const modeled: number[] = []
  let budget = 60000
  for (const m of measured) {
    if (m.features.some((f) => f.depth === null)) continue
    const blank = d.blanks.find((b) => b.id === m.id)!
    const outer = project(d, blank, m.height)
    const holes = blank.openings.map((o) => project(d, o, m.height))
    if (
      !valid(outer) ||
      outer.min.some((v) => v < 0) ||
      outer.max.some((v) => v > 180) ||
      holes.some(
        (h) => !valid(h) || inner(h.min, outer) <= 0 || inner(h.max, outer) <= 0
      )
    )
      continue
    const cells = []
    for (let x = Math.round(outer.min[0]) + 0.5; x < outer.max[0]; x++)
      for (let y = Math.round(outer.min[1]) + 0.5; y < outer.max[1]; y++) {
        if (--budget < 0) return { glb: undefined, modeled: [] }
        const k = holes.findIndex((h) => inner([x, y], h) >= 0)
        const height = k < 0 ? m.height : m.height - (m.features[k].depth ?? 0)
        if (height > 0) cells.push({ kind: "contact" as const, x, y, height })
      }
    if (cells.length) {
      modeled.push(m.id)
      clusters.push({ cells, open: false })
    }
  }
  return {
    modeled,
    glb: clusters.length
      ? model(
          clusters,
          1,
          new Map(),
          "simulation: projected rectangles with sparse Z checks"
        )
      : undefined,
  }
}
