import { along, axes, blockage, validBox, validProfile } from "./geometry.ts"
import type { Axis, Box, Pose, Profile, Segment } from "./geometry.ts"

/** One hypothesised face on a prism. min/max already include the uncertainty
 * along the search axis. The other coordinates describe guaranteed face coverage. */
export type Target = {
  label: string
  box: Box
  axis: Axis
  sign: 1 | -1
  point: Pose
  tolerance: number
  reason?: string
  span?: number
}
export type Hypothesis = {
  profile?: Profile
  obstacles: Box[]
  targets: Target[]
  references: boolean
}

export type Observation = { at: Pose; hit?: string; fault?: string }
export type Event = {
  label: string
  expected: Pose
  move?: Segment
  at: Pose
  refusal?: string
  span?: number
  fault?: string
  contact?: Pose
  normal?: Pose
  residual?: number
  plane?: Pose
  refinement?: boolean
}
export type Replay = { events: Event[]; stopped?: string; remaining: number }
const limit = 48
const reach = 8
const refinements = 6

/** No access to reference solids. A simulated contact is the only feedback. */
export function scan(
  scene: Hypothesis,
  observe: (segment: Segment, searches: number) => Observation
): Replay {
  const events: Event[] = []
  const { profile, obstacles } = scene
  const queue = scene.targets.map((target) => ({ target, refinement: false }))
  const result = (stopped?: string) => ({
    events,
    stopped,
    remaining: queue.length,
  })
  let pose = profile?.start ?? ([0, 0, 0] as const)
  const surfaces = new Map<string, number>()
  const samples = new Map<string, Event[]>()
  const tops = new Map<string, Pose[]>()
  let extra = 0
  let attempts = 0
  let searches = 0
  while (queue.length && attempts++ < limit) {
    const { target, refinement } = queue.shift()!
    const { axis, sign, box, label, tolerance } = target
    let expected = target.point
    const reject = (refusal: string) => {
      samples.delete(label)
      events.push({
        label,
        expected,
        refinement,
        at: pose,
        refusal,
        span: target.span,
      })
    }
    if (
      target.reason ||
      !profile ||
      !validProfile(profile) ||
      !obstacles.every(validBox)
    ) {
      reject(target.reason ?? "Enveloppe ou course inconnue")
      continue
    }
    const r = profile.radius
    if (axis !== 2) {
      const top = surfaces.get(box.name)
      if (top === undefined) {
        reject("Plan supérieur non établi")
        continue
      }
      expected = along(expected, 2, top - 0.65 * r)
    }
    const edge = sign === 1 ? box.max[axis] : box.min[axis]
    if (
      !obstacles.includes(box) ||
      !Number.isFinite(tolerance) ||
      tolerance < 0 ||
      tolerance + r >= reach ||
      Math.abs(edge - expected[axis] - sign * tolerance) > 1e-6 ||
      !expected.every(Number.isFinite) ||
      (axis === 2 && sign !== 1) ||
      axes.some(
        (i) =>
          i !== axis &&
          (expected[i] <= box.min[i] + (i === 2 ? r : r + tolerance) ||
            expected[i] >= box.max[i] - (i === 2 ? 0 : r + tolerance))
      )
    ) {
      reject("Face incertaine ou approche trop proche d’une arête")
      continue
    }
    const start = along(expected, axis, expected[axis] + sign * reach)
    const end = along(
      expected,
      axis,
      expected[axis] + sign * (r - tolerance - 0.05)
    )
    const above = along(start, 2, profile.start[2])
    if (above[2] < start[2]) {
      reject("Hauteur de transfert insuffisante")
      continue
    }
    // Prove the whole approach and the worst-case reverse before leaving the last pose.
    const path: Segment[] = [
      { from: pose, to: above, kind: "transfer" },
      { from: above, to: start, kind: "lower" },
      { from: start, to: end, kind: "search" },
      { from: end, to: start, kind: "withdraw" },
      { from: start, to: above, kind: "lift" },
    ]
    const blocked = path
      .map((m) => blockage(m, profile, obstacles, box))
      .find(Boolean)
    if (blocked) {
      reject(blocked)
      continue
    }
    let touch: Pose | undefined
    let measurement: Event | undefined
    for (const step of path) {
      const move = { ...step, from: pose }
      if (axes.every((i) => move.from[i] === move.to[i])) continue
      const unsafe = blockage(move, profile, obstacles, box)
      if (unsafe) return result(unsafe)
      if (move.kind === "search") searches++
      const { at, hit, fault } = observe(move, searches)
      const event: Event = { label, expected, move, at, refinement }
      events.push(event)
      const searching = move.kind === "search"
      let error = fault
      if (!error && hit !== undefined && (!searching || hit !== box.name))
        error = "Contact inattendu · " + hit
      if (!error && searching && hit === undefined) error = "Contact absent"
      if (
        !error &&
        axes.some(
          (i) =>
            !Number.isFinite(at[i]) ||
            (searching && i === axis
              ? Math.abs(at[i] - expected[i] - sign * r) > tolerance + 1e-6
              : Math.abs(at[i] - move.to[i]) > 1e-6)
        )
      )
        error = "Position incohérente"
      if (error) {
        event.fault = error
        return result(error)
      }
      pose = at
      if (searching) {
        touch = along(at, axis, at[axis] - sign * r)
        event.contact = touch
        measurement = event
      }
    }
    if (!touch || !measurement) return result("Mesure manquante")
    if (axis === 2) {
      const top = tops.get(box.name) ?? []
      top.push(touch)
      tops.set(box.name, top)

      if (top.length === 3) {
        const [a, b, c] = top
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          dz = b[2] - a[2]
        const ux = c[0] - a[0],
          uy = c[1] - a[1],
          uz = c[2] - a[2]
        const det = dx * uy - dy * ux
        if (Math.abs(det) > 1e-6) {
          const m = (dz * uy - dy * uz) / det,
            n = (dx * uz - dz * ux) / det
          events[events.length - 1].plane = [m, n, a[2] - m * a[0] - n * a[1]]
          if (Math.hypot(m, n) > 1e-6)
            return result("Pente hors du modèle horizontal")
          surfaces.set(box.name, touch[2])
        }
      }
      continue
    }
    // Even collinear samples can conceal a notch. Split the largest unsampled
    // span, then refine where the measured wall departs from its chord.
    const across = axis === 0 ? 1 : 0
    const readings = samples.get(label) ?? []
    readings.push(measurement)
    samples.set(label, readings)
    const points = readings.map((e) => e.at)
    points.sort((a, b) => a[across] - b[across])
    if (points.length < 3) continue
    const first = points[0],
      last = points[points.length - 1]
    if (last[across] - first[across] < 1e-6) continue
    const slope = (last[axis] - first[axis]) / (last[across] - first[across])
    const residual = (p: Pose) =>
      Math.abs(p[axis] - first[axis] - slope * (p[across] - first[across]))
    const deviation = Math.max(...points.map(residual)) / Math.hypot(1, slope)
    // Fit only a consistent line, and never extend it beyond the samples.
    // The correction is along the fitted normal, not the direction of motion.
    const normal = along(
      along([0, 0, 0], axis, sign / Math.hypot(1, slope)),
      across,
      (-sign * slope) / Math.hypot(1, slope)
    )
    for (const reading of readings) {
      reading.residual = deviation
      reading.normal = deviation < 0.01 ? normal : undefined
      if (reading.normal)
        reading.contact = along(
          along(reading.at, axis, reading.at[axis] - r * normal[axis]),
          across,
          reading.at[across] - r * normal[across]
        )
      else
        reading.contact = along(reading.at, axis, reading.at[axis] - sign * r)
    }
    if (extra >= refinements) continue
    let best = 0
    let midpoint = 0
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      const gap = b[across] - a[across]
      const score = gap * (1 + Math.max(residual(a), residual(b)))
      if (gap > 5 && score > best) {
        best = score
        midpoint = (a[across] + b[across]) / 2
      }
    }
    if (best) {
      queue.unshift({
        target: { ...target, point: along(target.point, across, midpoint) },
        refinement: true,
      })
      extra++
    }
  }
  return result(queue.length ? "Budget de cibles atteint" : undefined)
}
