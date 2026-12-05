import * as THREE from "three"
import { vi } from "vitest"
import { BedScene } from "@/components/workspace/viewer/bed-scene"
import type { BedSceneDependencies } from "@/components/workspace/viewer/bed-scene"
import { plateBed } from "@/components/workspace/bed-viewer-layout"
import type { PlatePlacement } from "@/components/workspace/bed-viewer-layout"
import type {
  PlatePresentation,
  PlateViewContext,
} from "@/components/workspace/viewer/plate-view"
import type { ViewerPlate } from "@/components/workspace/viewer/viewer-input"
import type { ViewerStageEvents } from "@/components/workspace/viewer/viewer-stage"
import type { ViewerAssetEvents } from "@/components/workspace/viewer/viewer-assets"
import type { ViewerPalette } from "@/components/workspace/viewer/palette"
import type { FrameCallback } from "@/components/workspace/viewer/render-loop"
import type { GCodeProgram } from "@/domain/nc/gcode"

const emptyProgram: GCodeProgram = {
  name: "empty",
  source: "",
  lines: [],
  lineCount: 0,
  segments: [],
  bounds: { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] },
  tools: [],
  unreadable: null,
  offsets: [],
}

export function viewerPlate(id: string): ViewerPlate {
  return {
    id,
    name: id,
    program: emptyProgram,
    machineProgram: emptyProgram,
    tools: [],
    toolpathBounds: null,
    stock: null,
    stockAnchor: [0, 0, 0],
    workOrigin: [0, 0, 0],
    deviceId: null,
  }
}

/** Real scene graph and cameras, but no renderer, asset loading or canvas colour resolution. */
export function bedSceneHarness(useDefaultPalette = false) {
  const container = document.createElement("div")
  const canvas = document.createElement("canvas")
  const renderer = { domElement: canvas, getPixelRatio: () => 2 }
  const graph = new THREE.Scene()
  const invalidate = vi.fn()
  const stageDispose = vi.fn(() => canvas.remove())
  const controlsDispose = vi.fn()
  const assetsDispose = vi.fn()
  const pipelineDispose = vi.fn()
  const error = vi.fn()
  const zoomChange = vi.fn()
  const selectPlate = vi.fn()
  const views = new Map<string, View>()
  const created: View[] = []

  class Stage {
    readonly renderer = renderer
    readonly scene = graph
    readonly canvas = canvas
    readonly invalidate = invalidate
    readonly dispose = stageDispose
    readonly resize: () => void

    constructor(
      element: HTMLElement,
      _frame: FrameCallback,
      events: ViewerStageEvents
    ) {
      element.append(canvas)
      this.resize = () => events.resize(800, 600)
    }
  }

  class Controls {
    readonly target = new THREE.Vector3()
    readonly update = vi.fn(() => false)
    readonly addEventListener = vi.fn()
    readonly dispose = controlsDispose
    enableRotate = true
  }

  class Assets {
    readonly dispose = assetsDispose
    constructor(readonly events: ViewerAssetEvents) {}
  }

  class View {
    readonly root = new THREE.Group()
    readonly machineBed
    readonly update = vi.fn((plate: ViewerPlate, placement: PlatePlacement) => {
      this.plate = plate
      this.root.position.x = placement.offsetX
    })
    readonly present = vi.fn((_presentation: PlatePresentation) => false)
    readonly setBed = vi.fn()
    readonly dispose = vi.fn(() => this.root.removeFromParent())

    constructor(
      public plate: ViewerPlate,
      readonly placement: PlatePlacement,
      readonly presentation: PlatePresentation,
      readonly context: PlateViewContext
    ) {
      this.machineBed = plateBed(plate)
      this.root.position.x = placement.offsetX
      views.set(plate.id, this)
      created.push(this)
    }
  }

  const color = () => new THREE.Color(0x123456)
  const palette: ViewerPalette = {
    primary: color(),
    rapid: color(),
    probe: color(),
    probePath: color(),
    touchOff: color(),
    nextTouch: color(),
    pathAhead: color(),
    workArea: color(),
    suppressed: color(),
    selectedPath: color(),
    problem: { error: color(), warning: color() },
  }
  const pipeline = { render: vi.fn(), dispose: pipelineDispose }
  // The concrete production classes have private GPU/loader state. The doubles
  // implement only the scene's exercised boundary; keep the cast in the harness.
  const dependencies = {
    Stage,
    Plate: View,
    Controls,
    Assets,
    pipeline: () => pipeline,
    ...(useDefaultPalette ? {} : { palette: () => palette }),
  } as unknown as BedSceneDependencies
  const scene = BedScene.create(
    container,
    new Map(),
    new Map(),
    { current: null },
    { selectPlate, zoomChange, error },
    async () => null,
    dependencies
  )

  return {
    scene,
    graph,
    views,
    created,
    invalidate,
    palette,
    stageDispose,
    controlsDispose,
    assetsDispose,
    pipelineDispose,
  }
}
