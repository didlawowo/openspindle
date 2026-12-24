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
export function references(
  raw: unknown,
  status: ProbeStatus,
  photoId?: string
) {
  const data = input.parse(raw)
  const { offer, photoLink } = status
  const token =
    photoId && photoLink?.id === photoId ? photoLink.token : offer?.token
  const age = Date.now() - data.checkedAt
  if (
    !offer ||
    data.token !== token ||
    data.source !== (status.simulator ? "simulator" : "controller") ||
    age < 0 ||
    age > 1800000
  )
    throw Error("Invalid local calibration")
  const nominal = offer.diameter
  const { spans, ring, marks } = data
  const corners = marks.slice(0, 4)
  const centre = marks[4].bed
  const quadrants = corners.map(({ bed }) =>
    [0, 1].map((i) => Math.sign(bed[i] - centre[i])).join(",")
  )
  if (new Set(quadrants).size !== 4) throw Error("Bad mark coverage")
  // Require a strictly convex perimeter, independent of input order.
  const angle = ([x, y]: number[]) => Math.atan2(y - centre[1], x - centre[0])
  const perimeter = corners
    .map((m) => m.bed)
    .sort((a, b) => angle(a) - angle(b))
  const inside = (p: number[], i: number) => {
    const a = perimeter[i],
      b = perimeter[(i + 1) % 4]
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  }
  for (let i = 0; i < 4; i++) {
    if (!(inside(perimeter[(i + 2) % 4], i) > 0 && inside(centre, i) > 0))
      throw Error("Invalid camera perimeter")
  }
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
  return {
    inside,
    checkedAt: data.checkedAt,
    calibration: {
      digest: calibrationDigest(data),
      expires: data.checkedAt + 1800000,
      orientation: data.orientation,
      x,
      y,
    },
  }
}

export function calibrate(raw: unknown, status: ProbeStatus, photoId?: string) {
  const { camera, discovery, offer } = status
  const { inside, checkedAt, calibration } = references(raw, status, photoId)
  const { x, y } = calibration
  if (
    !offer ||
    !camera ||
    !discovery ||
    discovery.at !== camera.at ||
    camera.stocks !== 1 ||
    camera.obstacles !== 0 ||
    discovery.blanks.length !== 1 ||
    discovery.obstacles.length ||
    checkedAt > camera.at
  )
    throw Error("Incompatible setup")
  const blank = discovery.blanks[0]
  if (blank.clipped || blank.openings.length) throw Error("Unknown interior")
  const error = camera.edgeError
  if (
    !error ||
    error[0] + Math.abs(x.offset) + x.residual > 4 ||
    error[1] + Math.abs(y.offset) + y.residual > 4
  )
    throw Error("Camera discrepancy exceeds plan margin")
  for (const step of camera.plans) {
    if (step.diameter !== offer.diameter) throw Error("Probe changed")
    const start = step.start.map((v, i) => v - discovery.origin[i])
    for (let i = 0; i < 4; i++) {
      if (!(inside(start, i) >= 0)) throw Error("Outside camera references")
    }
  }
  return calibration
}
