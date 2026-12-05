import type { Point3 } from "@/domain/primitives"
import type { ViewerPlate } from "./viewer/viewer-input"
import type { PlatePlacement } from "./bed-viewer-layout"

export type RackMarker = {
  center: Point3
  size: Point3
  occupied: boolean
}

/** Slots stay in machine registration; only the layout's display offset is applied. */
export function layoutRack(
  plates: readonly Pick<ViewerPlate, "deviceId" | "rackBoxes">[],
  placements: readonly Pick<PlatePlacement, "index" | "offsetX">[]
): RackMarker[] {
  const seen = new Set<string>()
  return placements.flatMap(({ index, offsetX }) => {
    const plate = plates[index]
    const boxes = plate.rackBoxes ?? []
    if (!boxes.length) return []
    const key = JSON.stringify([plate.deviceId, offsetX])
    if (seen.has(key)) return []
    seen.add(key)
    return boxes.map(({ min, max, toolId }) => ({
      center: [
        (min[0] + max[0]) / 2 + offsetX,
        (min[1] + max[1]) / 2,
        (min[2] + max[2]) / 2,
      ],
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
      occupied: toolId !== null,
    }))
  })
}
