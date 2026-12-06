import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { bedSceneHarness, viewerPlate } from "@/test/bed-scene-harness"
import { DEFAULT_KIT } from "@/domain/fixtures/catalog"
import { layoutPlates } from "../bed-viewer-layout"

describe("BedScene without a GPU", () => {
  let harness: ReturnType<typeof bedSceneHarness>

  beforeEach(() => {
    harness = bedSceneHarness()
  })

  afterEach(() => {
    harness.scene.dispose()
    expect(harness.stageDispose).toHaveBeenCalledTimes(1)
    expect(harness.controlsDispose).toHaveBeenCalledTimes(1)
    expect(harness.assetsDispose).toHaveBeenCalledTimes(1)
    expect(harness.pipelineDispose).toHaveBeenCalledTimes(1)
  })

  test("repositions every existing view on one bed and back", () => {
    const { scene, views, created, invalidate, palette, graph } = harness
    const plates = [viewerPlate("a"), viewerPlate("b")]
    const separate = layoutPlates(plates, DEFAULT_KIT.bed).placements
    scene.setPlates(plates)
    const [first, second] = created
    expect(first.placement).toEqual(separate[0])
    expect(second.placement).toEqual(separate[1])
    expect(first.root.position.x).toBe(0)
    expect(second.root.position.x).toBeGreaterThan(0)
    expect(first.context.palette).toBe(palette)
    expect(first.context.pixelRatio).toBe(2)
    expect(graph.children).toContain(first.root)
    expect(graph.children).toContain(second.root)

    invalidate.mockClear()
    scene.setSharedBed(true)
    const shared = layoutPlates(plates, DEFAULT_KIT.bed, true).placements
    expect(first.update).toHaveBeenCalledExactlyOnceWith(plates[0], shared[0])
    expect(second.update).toHaveBeenCalledExactlyOnceWith(plates[1], shared[1])
    expect(first.root.position.x).toBe(0)
    expect(second.root.position.x).toBe(0)
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(views.get("a")).toBe(first)
    expect(views.get("b")).toBe(second)
    expect(created).toHaveLength(2)

    first.update.mockClear()
    second.update.mockClear()
    invalidate.mockClear()
    scene.setSharedBed(false)
    expect(first.update).toHaveBeenCalledExactlyOnceWith(plates[0], separate[0])
    expect(second.update).toHaveBeenCalledExactlyOnceWith(
      plates[1],
      separate[1]
    )
    expect(second.root.position.x).toBe(separate[1].offsetX)
    expect(invalidate).toHaveBeenCalledTimes(1)
  })

  test("updates retained views and removes missing ones", () => {
    const { scene, created, graph, invalidate } = harness
    const a = viewerPlate("a")
    const b = viewerPlate("b")
    scene.setPlates([a, b])
    const [first, second] = created

    invalidate.mockClear()
    scene.setPlates([{ ...a }, { ...b }])
    expect(first.update).not.toHaveBeenCalled()
    expect(second.update).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()

    const renamed = { ...b, name: "renamed" }
    scene.setPlates([a, renamed])
    const layout = layoutPlates([a, renamed], DEFAULT_KIT.bed).placements
    expect(first.update).toHaveBeenCalledExactlyOnceWith(a, layout[0])
    expect(second.update).toHaveBeenCalledExactlyOnceWith(renamed, layout[1])
    expect(second.plate).toBe(renamed)
    expect(invalidate).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(2)

    scene.setPlates([renamed])
    expect(first.dispose).toHaveBeenCalledTimes(1)
    expect(graph.children).not.toContain(first.root)
    expect(second.dispose).not.toHaveBeenCalled()
    expect(second.root.position.x).toBe(0)
  })

  test("presents every view and invalidates only when a view changes", () => {
    const { scene, created, invalidate } = harness
    scene.setPlates([viewerPlate("a"), viewerPlate("b")])
    const [first, second] = created
    const presentation = {
      selectedPlateId: null,
      showRapids: true,
      showStock: false,
    }
    invalidate.mockClear()
    second.present.mockReturnValueOnce(true)
    scene.present(presentation)
    const expected = {
      active: false,
      showRapids: true,
      showStock: false,
      ranges: [],
      hidden: [],
      hiddenFixtures: [],
      problems: [],
      shownProblem: null,
      machineOrigin: null,
      liveTool: null,
      ghosts: undefined,
    }
    expect(first.present).toHaveBeenCalledExactlyOnceWith(expected)
    expect(second.present).toHaveBeenCalledExactlyOnceWith(expected)
    expect(invalidate).toHaveBeenCalledTimes(1)

    invalidate.mockClear()
    scene.present(presentation)
    expect(invalidate).not.toHaveBeenCalled()
  })
})

test("uses the production palette when no palette is injected", () => {
  const context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(null)
  const harness = bedSceneHarness(true)
  try {
    harness.scene.setPlates([viewerPlate("a")])
    const { palette } = harness.created[0].context
    expect(palette.primary.getHexString()).toBe("3159d7")
    expect(palette.probe.getHexString()).toBe("facc15")
    expect(palette).not.toBe(harness.palette)
  } finally {
    harness.scene.dispose()
    context.mockRestore()
  }
})
