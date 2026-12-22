import { GridMeasurementSchema } from "../../machine/contract/job.ts"
import { z } from "zod"

/** Across the local MCP boundary only identifiers travel toward the app.
 * Neither a coordinate nor a machine command can be requested. */
const xy = z.tuple([z.number(), z.number()])
const point = z.tuple([z.number(), z.number(), z.number()])
export const Corner = z.enum([
  "front-left",
  "front-right",
  "back-left",
  "back-right",
])
export const Offer = z.strictObject({
  token: z.uuid(),
  corner: Corner,
  start: xy,
  distance: xy,
  depth: z.number().positive(),
  diameter: z.number().positive(),
})
export const CameraReport = z.strictObject({
  at: z.number(),
  edgeError: xy.optional(),
  stocks: z.int().positive(),
  obstacles: z.int().nonnegative(),
  plans: z.array(Offer.omit({ token: true })).length(4),
})
const box = z.strictObject({ min: xy, max: xy, lensY: xy })
export const Discovery = z
  .strictObject({
    at: z.number(),
    origin: xy,
    lens: z.tuple([z.number(), z.number().positive()]),
    blanks: z
      .array(
        box.extend({
          id: z.int().positive(),
          clipped: z.boolean(),
          opticalZ: xy.optional(),
          openings: z.array(box).max(64),
        })
      )
      .max(32),
    obstacles: z.array(box.omit({ lensY: true })).max(64),
  })
  .refine((d) => d.blanks.reduce((n, b) => n + b.openings.length, 0) <= 64)
export type BedDiscovery = z.infer<typeof Discovery>
const axis = z.strictObject({
  offset: z.number(),
  residual: z.number().nonnegative(),
  diameter: z.number().positive(),
})
const calibration = z.strictObject({
  digest: z.string().length(64),
  expires: z.number(),
  orientation: z.number(),
  x: axis,
  y: axis,
})
export const Status = z.strictObject({
  at: z.number(),
  state: z.enum(["offline", "blocked", "reviewable", "running", "ended"]),
  offer: Offer.nullable(),
  pendingId: z.uuid().optional(),
  claim: z.boolean().optional(),
  checking: calibration.optional(),
  photoLink: z.strictObject({ id: z.uuid(), token: z.uuid() }).optional(),
  camera: CameraReport.optional(),
  simulator: z.literal(true).optional(),
  photoToken: z.uuid().optional(),
  discovery: Discovery.optional(),
  photoAvailable: z.boolean().optional(),
  reason: z.string().max(120),
  motionAuthorized: z.literal(false),
})
export const Proposal = z.strictObject({
  photoId: z.uuid().optional(),
  calibration: calibration.optional(),
  contour: z.literal(true).optional(),
  photo: z.literal(true).optional(),
  token: z.uuid(),
  id: z.uuid(),
  at: z.number(),
})
const Single = z.strictObject({
  calibration: calibration.optional(),
  id: z.uuid(),
  run: z.uuid(),
  source: z.enum(["controller", "simulator"]),
  plate: z.string().max(200),
  connection: z.uuid(),
  frame: z.string().max(200),
  corner: Corner,
  outcome: z.enum(["completed", "stopped", "failed", "lost", "unverified"]),
  points: z.array(point).max(16),
  times: z.array(z.number()).max(16),
  measured: z
    .strictObject({
      xy,
      height: z.number().positive(),
      support: z.number(),
      sensor: z.number(),
      diameter: z.number().positive(),
      tool: z.string().max(200),
    })
    .nullable(),
})
export const Receipt = Single.extend({
  contour: z
    .array(
      Single.pick({ corner: true, points: true, times: true, measured: true })
    )
    .length(4)
    .optional(),
})
export type ProbeReceipt = z.infer<typeof Receipt>
export type ProbeStatus = z.infer<typeof Status>
export type ProbeProposal = z.infer<typeof Proposal>
export const FRESH = 3500
export const REVIEW_MS = 120000
export const SharedGrid = z.strictObject({
  discovery: Discovery.optional(),
  run: z.uuid(),
  source: z.enum(["controller", "simulator"]),
  grid: GridMeasurementSchema.refine(
    (g) =>
      g.status === "completed" &&
      g.rows * g.columns <= 10000 &&
      g.heights.length === g.rows &&
      g.heights.every(
        (row) => row.length === g.columns && row.every((h) => h !== null)
      ) &&
      g.xCoordinates.length === g.columns &&
      g.yCoordinates.length === g.rows
  ),
})
export type ProbeGrid = z.infer<typeof SharedGrid>
export const probeMethods = {
  "probe.grid": { params: SharedGrid, result: z.boolean() },
  "probe.sync": {
    params: Status,
    result: z.strictObject({
      enabled: z.boolean(),
      proposal: Proposal.nullable(),
    }),
  },
  "probe.result": { params: Receipt, result: z.boolean() },
}
