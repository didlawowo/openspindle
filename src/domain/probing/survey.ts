import { z } from "zod"
import { EntityIdSchema, Point3Schema } from "../primitives"

import { originResult } from "./tasks/origin/result"
import {
  OriginParamsSchema,
  findsCorner,
  setsWorkZ,
  setsWorkXY,
} from "./tasks/origin/params"

const time = z.number().min(0).max(8640000000000000)
const RoutineSchema = z.object({
  operation: EntityIdSchema,
  params: OriginParamsSchema.pick({ routine: true, corner: true, axes: true }),
  tool: EntityIdSchema.nullable(),
  diameter: z.number().positive().nullable(),
})
const group = z
  .object({
    at: time,
    line: z.int().nonnegative().nullable(),
    points: z.array(Point3Schema).min(1).max(16),
    times: z.array(time).min(1).max(16).optional(),
    routine: RoutineSchema.nullable(),
  })
  .refine((g) => !g.times || g.times.length === g.points.length)
export const SurveySchema = z.object({
  run: z.uuid(),
  device: EntityIdSchema.nullable(),
  source: z.enum(["controller", "simulator", "unknown"]),
  started: time,
  outcome: z.enum(["completed", "stopped", "failed", "lost", "unverified"]),
  fault: z.string().max(512).nullable(),
  groups: z.array(group).max(100),
})
export type Survey = z.infer<typeof SurveySchema>
export const HISTORY_LIMIT = 20

/** A width belongs to the two opposing faces sampled along that axis only. */
export function dimensions(survey: Survey, g: Survey["groups"][number]) {
  const r = g.routine
  if (!r?.diameter || survey.outcome !== "completed" || survey.fault !== null)
    return null
  const { routine, axes } = r.params
  const sides = findsCorner(routine)
    ? 2
    : setsWorkXY(routine, axes).filter(Boolean).length * 2
  if (g.points.length !== 2 * (sides + Number(setsWorkZ(routine)))) return null
  const result = originResult(r.params, r.diameter, g.points)
  if (!result.complete || result.size.some((n) => n !== null && n <= 0))
    return null
  return result
}

/** Read-only, local handoff. No commands, device address, job names or free-form controller text. */
export function surveyReport(survey: Survey) {
  return {
    frame: "machine",
    units: "mm",
    run: survey.run,
    source: survey.source,
    outcome: survey.outcome,
    fault: survey.fault !== null,
    groups: survey.groups.map((g) => ({
      ...g,
      calculated: dimensions(survey, g),
    })),
  }
}
