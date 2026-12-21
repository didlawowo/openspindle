import { createHash } from "node:crypto"
import { z } from "zod"
import type { ProbeStatus } from "../../src/platform/contract/probe-review.ts"

const xy = z.tuple([z.number(), z.number()])
const reference = z.strictObject({ image: xy, bed: xy })
const input = z.strictObject({
  token: z.uuid(),
  source: z.enum(["controller", "simulator"]),
  checkedAt: z.number(),
  orientation: z.number().min(0).lt(360),
  probeInspected: z.literal(true),
  signalTransitionChecked: z.literal(true),
  ring: z.number().positive(),
  spans: z.array(xy).min(3).max(10),
  marks: z.array(reference).length(5),
})

function mean(values: number[]) {
  return values.reduce((a, b) => a + b, 0) / values.length
}

export function calibrationDigest(raw: unknown) {
  const data = input.parse(raw)
  return createHash("sha256").update(JSON.stringify(data)).digest("hex")
}

// Translation of already rectified bed coordinates. Four perimeter marks
// and an independent centre check. Never transform movement coordinates.
export function calibrate(raw: unknown, status: ProbeStatus) {
  const data = input.parse(raw)
  const { camera, discovery, offer } = status
  const age = Date.now() - data.checkedAt
  if (
    !offer ||
    !camera ||
    !discovery ||
    discovery.at !== camera.at ||
    camera.stocks !== 1 ||
    camera.obstacles !== 0 ||
    discovery.blanks.length !== 1 ||
    discovery.obstacles.length ||
    data.token !== offer.token ||
    data.source !== (status.simulator ? "simulator" : "controller") ||
    age < 0 ||
    age > 1800000 ||
    data.checkedAt > camera.at
  )
    throw Error("Incompatible setup")
  const blank = discovery.blanks[0]
  if (blank.clipped || blank.openings.length) throw Error("Unknown interior")

  const nominal = offer.diameter
  const { spans, ring, marks } = data
  const corners = marks.slice(0, 4)
  const centre = marks[4].bed
  const quadrants = corners.map(({ bed }) =>
    [0, 1].map((i) => Math.sign(bed[i] - centre[i])).join(",")
  )
  if (new Set(quadrants).size !== 4) throw Error("Bad mark coverage")
  function axis(i: number) {
    const distances = corners.map((m) => Math.abs(m.bed[i] - centre[i]))
    if (Math.min(...distances) < 20) throw Error("Short baseline")
    const offset = mean(corners.map((m) => m.bed[i] - m.image[i]))
    const residual = Math.max(
      ...marks.map((m) => Math.abs(m.bed[i] - m.image[i] - offset))
    )
    const diameters = spans.map((s) => ring - s[i])
    const diameter = mean(diameters)
    if (
      Math.abs(offset) + residual > 1 ||
      residual > 0.5 ||
      spans.some((s) => s[i] <= 0) ||
      Math.max(...diameters) - Math.min(...diameters) > 0.05 ||
      Math.abs(diameter - nominal) > 0.1
    )
      throw Error("Unstable reference")
    return { offset, residual, diameter }
  }
  const x = axis(0)
  const y = axis(1)
  const error = camera.edgeError
  if (
    !error ||
    error[0] + Math.abs(x.offset) + x.residual > 4 ||
    error[1] + Math.abs(y.offset) + y.residual > 4
  )
    throw Error("Camera discrepancy exceeds plan margin")
  for (const step of camera.plans) {
    if (step.diameter !== offer.diameter) throw Error("Probe changed")
    for (const i of [0, 1]) {
      const start = step.start[i] - discovery.origin[i]
      const values = corners.map((m) => m.bed[i])
      if (start < Math.min(...values) || start > Math.max(...values))
        throw Error("Outside camera references")
    }
  }
  return {
    digest: calibrationDigest(data),
    expires: data.checkedAt + 1800000,
    orientation: data.orientation,
    x,
    y,
  }
}
