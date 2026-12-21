import { BoxGeometry } from "three"
import { writeGlbParts } from "../../../src/formats/models/glb.ts"
import type { GlbPart } from "../../../src/formats/models/glb.ts"
import type { ProbeReceipt } from "../../../src/platform/contract/probe-review.ts"

// A consistency screen for a visualization, never a machining tolerance.
function consistent(values: number[]) {
  if (Math.max(...values) - Math.min(...values) > 0.1)
    throw Error("Inconsistent corners")
  return values.reduce((x, y) => x + y, 0) / values.length
}

export function envelope(input: ProbeReceipt[]) {
  const batch = input.length === 1 ? input[0].contour : undefined
  if (!batch && input.some((r) => r.contour))
    throw Error("Do not mix camera and individual surveys")
  const records = batch ? batch.map((r) => ({ ...input[0], ...r })) : input
  const first = records[0]
  if (
    records.length !== 4 ||
    new Set(records.map((r) => r.corner)).size !== 4 ||
    (!batch &&
      (new Set(records.map((r) => r.id)).size !== 4 ||
        new Set(records.map((r) => r.run)).size !== 4)) ||
    (batch &&
      records.some((r, i) => i > 0 && r.times[0] <= records[i - 1].times[5]))
  )
    throw Error("Four distinct corners required")
  const corners = records.map((r) => {
    const m = r.measured
    if (
      !m ||
      r.outcome !== "completed" ||
      r.source !== first.source ||
      r.plate !== first.plate ||
      r.connection !== first.connection ||
      r.frame !== first.frame ||
      m.tool !== first.measured?.tool ||
      m.diameter !== first.measured.diameter ||
      m.support !== first.measured.support ||
      r.points.length !== 6 ||
      r.times.length !== 6 ||
      r.times.some((t, i) => t <= 0 || (i > 0 && t < r.times[i - 1]))
    )
      throw Error("Incompatible surveys")
    return { corner: r.corner, ...m }
  })
  consistent(corners.map((c) => c.sensor))
  const side = (label: string, axis: number) =>
    consistent(
      corners.filter((c) => c.corner.includes(label)).map((c) => c.xy[axis])
    )
  const lo = [side("left", 0), side("front", 1), corners[0].support]
  const hi = [
    side("right", 0),
    side("back", 1),
    lo[2] + consistent(corners.map((c) => c.height)),
  ]
  const size = hi.map((v, i) => v - lo[i])
  if (
    size.some((v) => !Number.isFinite(v) || v <= 0 || v > 500) ||
    [...lo, ...hi].some((v) => Math.abs(v) > 1000)
  )
    throw Error("Invalid bounds")
  const extras = {
    kind: "estimated exterior only",
    units: "mm",
    frame: "bed",
    lo,
    hi,
    size,
    unknown: "interior, recesses, flatness, underside and clearances",
    source: first.source,
    runs: [...new Set(records.map((r) => r.run))],
  }
  const parts: GlbPart[] = []
  const line = Math.min(0.25, ...size.map((v) => v / 10))
  for (let axis = 0; axis < 3; axis++)
    for (let mask = 0; mask < 4; mask++) {
      const lengths = size.map((v, i) => (i === axis ? v : line))
      const center = lo.map((v, i) =>
        i === axis
          ? v + size[i] / 2
          : mask & (1 << (((i + 3 - axis) % 3) - 1))
            ? hi[i] - line / 2
            : v + line / 2
      )
      const g = new BoxGeometry(...lengths).translate(
        center[0],
        center[1],
        center[2]
      )
      parts.push({
        name: "Estimated edge " + parts.length,
        mesh: {
          positions: g.getAttribute("position").array,
          normals: g.getAttribute("normal").array,
          indices: g.getIndex()!.array,
        },
        material: { color: [1, 0.5, 0.1], metallic: 0, roughness: 0.7 },
      })
    }
  return {
    extras,
    glb: writeGlbParts(parts, {
      name: "Estimated exterior",
      generator: "OpenSpindle supervised",
      extras,
    }),
  }
}
