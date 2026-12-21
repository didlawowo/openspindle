/** Offline scan coordinates in mm, Z up, origin on the support. Poses are ball centres. */
export type Pose = readonly [number, number, number]
export type Box = { name: string; min: Pose; max: Pose }
export type Profile = {
  travel: Box
  start: Pose
  radius: number
  // Conservative, fixed envelopes relative to the ball centre, including cable slack.
  parts: Record<"stem" | "body" | "holder" | "cable", Box>
}

export type Segment = {
  from: Pose
  to: Pose
  kind: "transfer" | "lower" | "search" | "withdraw" | "lift"
}
export const axes = [0, 1, 2] as const
export type Axis = (typeof axes)[number]

export function along(p: Pose, axis: Axis, value: number): Pose {
  const q: [number, number, number] = [...p]
  q[axis] = value
  return q
}

export function validBox(box: Box | undefined) {
  if (!box) return false
  return axes.every(
    (i) =>
      Number.isFinite(box.min[i]) &&
      Number.isFinite(box.max[i]) &&
      box.min[i] < box.max[i]
  )
}

export function validProfile(p: Profile) {
  return (
    Number.isFinite(p.radius) &&
    p.radius > 0 &&
    validBox(p.travel) &&
    axes.every((i) => Number.isFinite(p.start[i])) &&
    [p.parts.stem, p.parts.body, p.parts.holder, p.parts.cable].every((b) =>
      validBox(b)
    )
  )
}

/** Closed swept bounding box. Exact for an axis-aligned box translating on one axis,
 * conservative for diagonal transfers and the ball. Obstacles already include uncertainty. */
export function blockage(
  move: Segment,
  profile: Profile,
  obstacles: readonly Box[],
  allowed?: Box
) {
  const { from, to } = move
  const { travel, radius: r, parts } = profile
  if (
    axes.some(
      (i) =>
        !Number.isFinite(to[i]) ||
        Math.abs(to[i] - from[i]) > 250 ||
        Math.min(from[i], to[i]) < travel.min[i] ||
        Math.max(from[i], to[i]) > travel.max[i]
    )
  )
    return "Limite de course ou de déplacement"
  const ball: Box = { name: "Bille", min: [-r, -r, -r], max: [r, r, r] }
  for (const part of [ball, ...Object.values(parts)]) {
    for (const box of obstacles) {
      // Only the intended contact and its exact reverse can enter the target envelope.
      if (
        part === ball &&
        box === allowed &&
        (move.kind === "search" || move.kind === "withdraw")
      )
        continue
      if (
        axes.every(
          (i) =>
            Math.min(from[i], to[i]) + part.min[i] <= box.max[i] &&
            Math.max(from[i], to[i]) + part.max[i] >= box.min[i]
        )
      )
        return part.name + " · " + box.name
    }
  }
  return null
}
