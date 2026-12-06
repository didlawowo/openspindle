import { describe, expect, test, vi } from "vitest"
import type * as THREE from "three"
import { layoutRack } from "./rack-viewer-layout"
import { RackView } from "./viewer/rack-view"
import type { RackBox } from "@/domain/fixtures/rack-diagnostics"

const boxes: RackBox[] = [
  { min: [2, 4, 6], max: [12, 18, 22], toolId: "a" },
  { min: [20, 30, 40], max: [24, 36, 48], toolId: null },
]
const plate = { deviceId: "device", rackBoxes: boxes }

describe("rack viewer", () => {
  test("machine registration, display offset, envelope size and occupied state are exact", () => {
    expect(layoutRack([plate], [{ index: 0, offsetX: 100 }])).toEqual([
      { center: [107, 11, 14], size: [10, 14, 16], occupied: true },
      { center: [122, 33, 44], size: [4, 6, 8], occupied: false },
    ])
    expect(
      layoutRack([plate, plate], [
        { index: 0, offsetX: 0 },
        { index: 1, offsetX: 0 },
      ])
    ).toHaveLength(2)
    expect(
      layoutRack([plate, plate], [
        { index: 0, offsetX: 0 },
        { index: 1, offsetX: 10 },
      ])
    ).toHaveLength(4)
    expect(
      layoutRack([plate, { ...plate, deviceId: "other" }], [
        { index: 0, offsetX: 0 },
        { index: 1, offsetX: 0 },
      ])
    ).toHaveLength(4)
    const empty = layoutRack([{ deviceId: null }], [{ index: 0, offsetX: 0 }])
    expect(empty).toEqual([])
  })

  test("rendered boxes use the layout, distinguish occupancy and release resources on update", () => {
    const rackView = new RackView()
    rackView.update(layoutRack([plate], [{ index: 0, offsetX: 100 }]))
    type RackMesh = THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>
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
