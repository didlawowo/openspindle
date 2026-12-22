import { sensor } from "./contact.ts"
import type { Fault, Solid } from "./contact.ts"
import { profile } from "./scenes.ts"
import { blockage } from "../../../src/domain/probing/tasks/scan/geometry.ts"
import type {
  Pose,
  Segment,
} from "../../../src/domain/probing/tasks/scan/geometry.ts"

export type Sample = { x: number; y: number } & (
  | { kind: "contact"; centre: Pose; height: number }
  | { kind: "excluded"; reason: string }
  | { kind: "fault"; reason: string; at: Pose }
)
export type SceneId = "pair" | "shifted" | "empty" | "workshop"
export const field = { min: 10, max: 170, supportZ: 1 }
const fixtures: Solid[] = [
  { material: "clamp", name: "Bride", min: [90, 135, 1], max: [130, 145, 10] },
  { material: "clamp", name: "Vis", min: [105, 136, 1], max: [112, 143, 17] },
]

/** Only this simulator knows what is on the bed. The caller gets no target
 * identifiers or stock dimensions, including when a search misses. */
export function bench(scene: SceneId, fault?: Fault) {
  const solids: Solid[] = [
    {
      name: "Support",
      material: "support",
      min: [0, 0, -1],
      max: [180, 180, field.supportZ],
    },
    ...fixtures,
  ]
  if (scene !== "empty") {
    const dx = scene === "shifted" ? 8.5 : 0
    const dy = scene === "shifted" ? -8 : 0
    function stock(
      x: number,
      y: number,
      right: number,
      back: number,
      h: number
    ) {
      solids.push({
        name: "Surface",
        material: "stock",
        min: [x + dx, y + dy, 1],
        max: [right + dx, back + dy, 1 + h],
      })
    }
    stock(25, 35, 45, 115, 6)
    stock(70, 35, 90, 115, 6)
    stock(45, 35, 70, 60, 6)
    stock(45, 85, 70, 115, 6)
    if (scene === "workshop") {
      // A second frame with a floor at 4 mm and a third with a through slot.
      stock(105, 25, 120, 95, 9)
      stock(145, 25, 160, 95, 9)
      stock(120, 25, 145, 45, 9)
      stock(120, 75, 145, 95, 9)
      stock(120, 45, 145, 75, 4)
      stock(20, 125, 35, 160, 7)
      stock(60, 125, 75, 160, 7)
      stock(35, 125, 60, 135, 7)
      stock(35, 150, 60, 160, 7)
    } else stock(110, 45, 150, 105, 9)
  }
  const observe = sensor(profile, solids, fault)
  let pose = profile.start
  let searches = 0
  let stopped: string | undefined
  return (x: number, y: number): Sample => {
    if (stopped) return { x, y, kind: "fault", reason: stopped, at: pose }
    const above: Pose = [x, y, profile.start[2]]
    const bottom: Pose = [x, y, profile.travel.min[2]]
    const route: Segment[] = [
      { from: pose, to: above, kind: "transfer" },
      { from: above, to: bottom, kind: "search" },
      { from: bottom, to: above, kind: "withdraw" },
    ]
    for (const move of route) {
      const reason = blockage(move, profile, fixtures)
      if (reason) return { kind: "excluded", x, y, reason }
    }
    let centre: Pose | undefined
    for (const move of route) {
      const search = move.kind === "search"
      if (search) searches++
      const result = observe({ ...move, from: pose }, searches)
      pose = result.at
      const inconsistent = pose.some(
        (v, i) =>
          !Number.isFinite(v) ||
          (search && i === 2
            ? v < bottom[2] || v > above[2]
            : Math.abs(v - move.to[i]) > 1e-6)
      )
      if (result.fault) stopped = result.fault
      else if (inconsistent) stopped = "Inconsistent position"
      else if (search && !result.hit) stopped = "Missing trigger"
      else if (search && result.hit !== "Surface" && result.hit !== "Support")
        stopped = "Unexpected contact"
      else if (!search && result.hit) stopped = "Collision outside search"
      if (stopped) return { kind: "fault", reason: stopped, x, y, at: pose }
      if (search) centre = pose
    }
    if (!centre) throw new Error("Missing observation")
    return {
      kind: "contact",
      x,
      y,
      centre,
      height:
        Math.round((centre[2] - profile.radius - field.supportZ) * 10000) /
        10000,
    }
  }
}
