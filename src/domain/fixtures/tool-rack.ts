import { z } from "zod"
import {
  CoordinateSchema,
  EntityIdSchema,
  Point3Schema,
  fail,
  ok,
  schemaIssue,
} from "../primitives"
import type { Result } from "../primitives"

export const ToolRackSchema = z.object({
  slots: z
    .array(
      z.object({ position: Point3Schema, toolId: EntityIdSchema.nullable() })
    )
    .min(1)
    .max(32),
  approachHeight: CoordinateSchema,
  clearanceDirection: z.enum(["+X", "-X", "+Y", "-Y"]),
  safeTravelHeight: CoordinateSchema,
  slotSize: z.tuple([
    CoordinateSchema.positive(),
    CoordinateSchema.positive(),
    CoordinateSchema.positive(),
  ]),
})

export type ToolRack = z.infer<typeof ToolRackSchema>

/** Slot numbers are one-based; an empty slot holds no library tool. */
export function assignRackSlot(
  rack: ToolRack,
  slot: number,
  toolId: string | null,
  library: readonly { readonly id: string }[]
): Result<ToolRack> {
  if (!Number.isInteger(slot) || slot < 1 || slot > rack.slots.length)
    return fail("The rack slot does not exist.")
  const entry = rack.slots[slot - 1]
  if (toolId !== null && !library.some((tool) => tool.id === toolId))
    return fail("The tool is not in the library.")
  if (entry.toolId === toolId) return ok(rack)
  return ok({
    ...rack,
    slots: rack.slots.map((item, index) =>
      index === slot - 1 ? { ...item, toolId } : item
    ),
  })
}

/** A rack is optional and its values are checked before being stored. */
export function validateRack(rack: ToolRack | null): Result<ToolRack | null> {
  const issue = schemaIssue(ToolRackSchema.nullable(), rack)
  return issue ? fail(issue) : ok(rack)
}
