import { describe, expect, test, vi } from "vitest"
import type { BoxGeometry, Mesh, MeshStandardMaterial } from "three"
import { layoutRack } from "./rack-viewer-layout"
import { RackView } from "./viewer/rack-view"
import type { RackBox } from "@/domain/fixtures/rack-diagnostics"

type RackMesh = Mesh<BoxGeometry, MeshStandardMaterial>

const boxes: RackBox[] = [
  { min: [2, 4, 6], max: [12, 18, 22], toolId: "a" },
  { min: [20, 30, 40], max: [24, 36, 48], toolId: null },
]
const plate = { deviceId: "device", rackBoxes: boxes }

describe("rack viewer", () => {
  test("registration, display offset, size and occupied state are exact", () => {
    const markers = layoutRack([plate], [{ index: 0, offsetX: 100 }])
    expect(markers).toEqual([
      { center: [107, 11, 14], size: [10, 14, 16], occupied: true },
      { center: [122, 33, 44], size: [4, 6, 8], occupied: false },
    ])
    const firstPlacement = { index: 0, offsetX: 0 }
    const sharedPlacement = { index: 1, offsetX: 0 }
    const separatePlacement = { index: 1, offsetX: 10 }
    const shared = [firstPlacement, sharedPlacement]
    const separate = [firstPlacement, separatePlacement]
    const other = { ...plate, deviceId: "other" }
    expect(layoutRack([plate, plate], shared)).toHaveLength(2)
    expect(layoutRack([plate, plate], separate)).toHaveLength(4)
    expect(layoutRack([plate, other], shared)).toHaveLength(4)
    const empty = { deviceId: null }
    expect(layoutRack([empty], [{ index: 0, offsetX: 0 }])).toEqual([])
  })

  test("boxes use the layout, show occupancy and release resources", () => {
    const rackView = new RackView()
    const markers = layoutRack([plate], [{ index: 0, offsetX: 100 }])
    rackView.update(markers)
    const [first, second] = rackView.root.children as RackMesh[]
    expect(first.position.toArray()).toEqual([107, 11, 14])
    expect(first.geometry.parameters).toMatchObject({
      width: 10,
      height: 14,
      depth: 16,
    })
    expect(first.material.color.getHex()).toBe(0x4488bb)
    expect(second.material.color.getHex()).toBe(0x999999)
    expect(first.material.transparent).toBe(true)
    expect(first.material.opacity).toBe(0.65)
    const disposeGeometry = vi.spyOn(first.geometry, "dispose")
    const disposeMaterial = vi.spyOn(first.material, "dispose")
    rackView.update([])
    expect(disposeGeometry).toHaveBeenCalledOnce()
    expect(disposeMaterial).toHaveBeenCalledOnce()
    expect(rackView.root.children).toEqual([])
  })
})
