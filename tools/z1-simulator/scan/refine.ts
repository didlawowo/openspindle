import type { Sample } from "./bench.ts"
import type { Grid } from "./reconstruct.ts"

export type Edges = Map<string, number>
export function corrected(edges: Edges, axis: number, value: number) {
  return edges.get(axis + ":" + value) ?? value
}

/** Refine transitions between support and material. Three separated cuts
 * must agree on an axis-aligned wall. At tangency the ball centre lies a
 * radius outside the wall. This assumes a vertical step taller than the ball
 * radius. A masked or inconclusive transition stays at raster resolution. */
export function refine(
  grid: Grid,
  ordered: Sample[],
  radius: number,
  touch: (x: number, y: number) => Sample,
  budget: number
) {
  const { columns, pitch } = grid
  const candidates = new Map<
    string,
    Array<{
      axis: number
      face: number
      inside: number
      outside: number
      cross: number
    }>
  >()
  for (const [i, a] of ordered.entries()) {
    if (a.kind !== "contact") continue
    for (const axis of [0, 1]) {
      if (axis === 0 && (i + 1) % columns === 0) continue
      const b = ordered.at(i + (axis === 0 ? 1 : columns))
      if (b?.kind !== "contact" || a.height > 0 === b.height > 0) continue
      const dim = axis === 0 ? "x" : "y"
      const face = (a[dim] + b[dim]) / 2
      const key = axis + ":" + face
      const list = candidates.get(key) ?? []
      list.push({
        axis,
        face,
        inside: a.height > 0 ? a[dim] : b[dim],
        outside: a.height > 0 ? b[dim] : a[dim],
        cross: axis === 0 ? a.y : a.x,
      })
      candidates.set(key, list)
    }
  }
  const edges: Edges = new Map()
  for (const [key, list] of candidates) {
    if (list.length < 3 || budget < 27) continue
    const positions: number[] = []
    for (const fraction of [0.25, 0.5, 0.75]) {
      const { axis, cross, inside, outside } =
        list[Math.floor(list.length * fraction)]
      let lo = outside,
        hi = inside
      for (let iteration = 0; iteration < 9; iteration++) {
        const mid = (lo + hi) / 2
        budget--
        const result = axis === 0 ? touch(mid, cross) : touch(cross, mid)
        if (result.kind === "fault") return edges
        if (result.kind === "excluded") break
        if (result.height > 0) hi = mid
        else lo = mid
        if (iteration === 8)
          positions.push((lo + hi) / 2 + Math.sign(inside - outside) * radius)
      }
    }
    if (
      positions.length !== 3 ||
      Math.max(...positions) - Math.min(...positions) > 0.03
    )
      continue
    const { axis, face } = list[0]
    const value = positions.sort((a, b) => a - b)[1]
    if (
      value <= corrected(edges, axis, face - pitch) ||
      value >= corrected(edges, axis, face + pitch)
    )
      continue
    edges.set(key, Math.round(value * 100) / 100)
  }
  return edges
}
