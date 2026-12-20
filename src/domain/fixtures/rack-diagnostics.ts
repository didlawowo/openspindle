import { PLATE_SUBJECT, toolSubject, warning } from "../diagnostics"
import type { Diagnostic } from "../diagnostics"
import type { FixtureKit } from "./fixture-kit"
import type { Plate, PlateSetup } from "../plate/plate"
import { stockBox, stocksTouch } from "../plate/bed-conflicts"
import { fixtureSolids } from "./solids"
import { toolNumberText } from "../primitives"
import type { Point3 } from "../primitives"
import type { Tool } from "../tools/tool"

export type RackBox = {
  min: Point3
  max: Point3
  toolId: string | null
}

/** Rack envelopes registered in bed coordinates, using the kit's nominal machine Z frame. */
export function rackBoxes(setup: PlateSetup, kit: FixtureKit): RackBox[] {
  const rack = setup.toolRack
  const firmware = kit.firmware
  if (!rack || !firmware) return []
  const frame = {
    anchors: setup.anchors ?? kit.factoryAnchors(setup.deviceId),
    workOrigin: setup.workOrigin,
    stock: null,
    supportZ: kit.tableTop,
    solids: [],
  }
  return rack.slots.map(({ position, toolId }) => {
    const [x, y, z] = firmware.bedPosition(frame, position)
    const [w, d, h] = rack.slotSize
    return {
      min: [x - w / 2, y - d / 2, z],
      max: [x + w / 2, y + d / 2, z + h],
      toolId,
    }
  })
}

/** Only an installed rack is checked; this is advisory and does not change NC or Run. */
export function rackDiagnostics(
  plate: Plate,
  kit: FixtureKit,
  library: readonly Tool[]
): Diagnostic[] {
  const rack = plate.setup.toolRack
  if (!rack) return []
  const result: Diagnostic[] = []
  for (const entry of plate.tools) {
    const tool = library.find((item) => item.id === entry.toolId)
    if (!tool || rack.slots.some((slot) => slot.toolId === tool.id)) continue
    result.push(
      warning(
        "tool-not-in-rack",
        `${toolNumberText(entry.number)} (${tool.name}) is not in the tool rack.`,
        { subject: toolSubject(entry.number), fix: { kind: "assign-rack" } }
      )
    )
  }
  const stock = stockBox(plate)
  const obstacles = fixtureSolids(plate.setup.fixtures)
  for (const [index, box] of rackBoxes(plate.setup, kit).entries()) {
    const names = obstacles
      .filter((obstacle) => stocksTouch(box, obstacle))
      .map(({ name }) => name)
    if (stock && stocksTouch(box, stock)) names.push("stock")
    if (!names.length) continue
    result.push(
      warning(
        "rack-collision",
        `Rack slot ${index + 1} overlaps ${names.join(", ")}.`,
        {
          subject: PLATE_SUBJECT,
          places: [{ kind: "area", min: box.min, max: box.max }],
          fix: { kind: "assign-rack" },
        }
      )
    )
  }
  return result
}
