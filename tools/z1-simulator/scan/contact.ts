import { axes } from "../../../src/domain/probing/tasks/scan/geometry.ts"
import type {
  Box,
  Pose,
  Profile,
  Segment,
} from "../../../src/domain/probing/tasks/scan/geometry.ts"
import type { Observation } from "../../../src/domain/probing/tasks/scan/plan.ts"

export type Solid = Box & {
  rotation?: number
  material: "stock" | "clamp" | "support" | "brass"
}
export type Fault = "alarm" | "missing" | "drift"
function interpolate(a: Pose, b: Pose, t: number): Pose {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
}

/** Return the first time a sphere meets a rotated prism. Distance to a convex
 * set along a line is convex. Locate its minimum, then bisect the entering side.
 * No discrete step can jump over a thin obstacle. */
function first(move: Segment, solid: Solid, radius: number, part?: Box) {
  const angle = solid.rotation ?? 0
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const { min, max } = solid
  const x = (min[0] + max[0]) / 2,
    y = (min[1] + max[1]) / 2
  function local(p: Pose): Pose {
    const dx = p[0] - x,
      dy = p[1] - y
    return [x + c * dx + s * dy, y - s * dx + c * dy, p[2]]
  }
  const a = local(move.from),
    b = local(move.to)
  // Enclose a turned non-spherical part in the solid's local frame.
  const offsets = (u: number, v: number, i: 0 | 1) => {
    if (!part) return 0
    return (
      u * part[u >= 0 ? "max" : "min"][i] +
      v * part[v >= 0 ? "max" : "min"][1 - i]
    )
  }
  const low: Pose = [
    min[0] - offsets(c, s, 0),
    min[1] - offsets(c, -s, 1),
    min[2] - (part?.max[2] ?? 0),
  ]
  const high: Pose = [
    max[0] + offsets(-c, -s, 0),
    max[1] + offsets(-c, s, 1),
    max[2] - (part?.min[2] ?? 0),
  ]
  function distance(t: number) {
    const p = interpolate(a, b, t)
    let d = 0
    for (const i of axes) d += Math.max(low[i] - p[i], 0, p[i] - high[i]) ** 2
    return Math.sqrt(d) - radius
  }
  if (distance(0) <= 1e-8) {
    if (
      !part &&
      move.kind === "withdraw" &&
      distance(0) >= -1e-8 &&
      distance(1e-5) > 1e-8
    )
      return
    return 0
  }
  let lo = 0,
    hi = 1
  for (let n = 0; n < 64; n++) {
    const u = (2 * lo + hi) / 3,
      v = (lo + 2 * hi) / 3
    if (distance(u) <= distance(v)) hi = v
    else lo = u
  }
  if (distance(hi) > 1e-8) return
  lo = 0
  for (let n = 0; n < 48; n++) {
    const t = (lo + hi) / 2
    if (distance(t) > 1e-8) lo = t
    else hi = t
  }
  return hi
}

/** This side knows the reference scene but never receives a target or its identity. */
export function sensor(profile: Profile, solids: Solid[], fault?: Fault) {
  return (move: Segment, searches: number): Observation => {
    const injected =
      move.kind === "search" && searches === 2 ? fault : undefined
    if (injected === "alarm") return { at: move.from, fault: "Alarme de sonde" }
    let time = Infinity
    let hit: string | undefined
    for (const solid of solids) {
      for (const part of [undefined, ...Object.values(profile.parts)]) {
        const t = first(move, solid, part ? 0 : profile.radius, part)
        if (t === undefined || t > time + 1e-8) continue
        if (t < time - 1e-8 || part)
          hit = part ? part.name + " · " + solid.name : solid.name
        else if (hit !== solid.name) hit = "Contact simultané"
        time = Math.min(time, t)
      }
    }
    const at = interpolate(move.from, move.to, Math.min(time, 1))
    if (injected === "missing") return { at }
    if (injected === "drift") return { at: [at[0] + 1, at[1], at[2]], hit }
    return { at, hit }
  }
}

/** After replay only. Distance of a reconstructed contact to the closest actual stock face. */
export function surfaceError(p: Pose, solids: Solid[]) {
  return Math.min(
    ...solids
      .filter((s) => s.material === "stock" || s.material === "brass")
      .map((solid) => {
        const { min, max } = solid
        const a = solid.rotation ?? 0
        const x = p[0] - (min[0] + max[0]) / 2,
          y = p[1] - (min[1] + max[1]) / 2
        const gaps = [
          Math.abs(Math.cos(a) * x + Math.sin(a) * y) - (max[0] - min[0]) / 2,
          Math.abs(Math.cos(a) * y - Math.sin(a) * x) - (max[1] - min[1]) / 2,
          Math.max(min[2] - p[2], p[2] - max[2]),
        ]
        if (Math.max(...gaps) < 0) return -Math.max(...gaps)
        return Math.hypot(...gaps.map((d) => Math.max(0, d)))
      })
  )
}
