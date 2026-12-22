import { calibrate } from "../../../electron/main/scan-calibration"
import workshop from "../../../tools/z1-simulator/scan/workshop-camera.json"
import { validateGlb } from "@/formats/models/glb"
import { session as scanSession } from "../../../tools/z1-simulator/scan/session"
import { discoverBed } from "@/domain/fixtures/bed-discovery"
import { detectGrid } from "../../../tools/z1-simulator/scan/grid"

import { standsUnder } from "@/domain/fixtures/solids"
import type { PhotoScene } from "./simulated-photo"

import { test, expect } from "vitest"
import { cameraSurvey } from "@/domain/fixtures/makera-z1/3d-probe/camera"
import { probe3dMachineZ } from "@/domain/fixtures/makera-z1/tool-setter"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import { createTool } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import {
  newProbingOperation,
  PROBING_STRATEGIES,
} from "@/domain/probing/strategies"
import { simulatedLens, simulatedPhoto } from "./simulated-photo"
import { bedMosaic, mosaicPixels } from "@/domain/fixtures/bed-photo"
import { bedObjects } from "@/domain/fixtures/bed-objects"
import { clampMatches } from "@/domain/fixtures/clamp-matching"
import { stockBox } from "@/domain/plate/bed-conflicts"
import { receipt } from "@/features/job/probe-receipt"
import { collectSurvey } from "@/features/job/survey"
import type { JobViewOf } from "@/features/job/job-view"
import { simulateCorners } from "../../../tools/z1-simulator/scan/corners"
import { envelope } from "../../../tools/z1-simulator/scan/envelope"
import { Receipt, SharedGrid } from "@/platform/contract/probe-review"
import type { Stock } from "@/domain/stock/stock"
import type { Solid } from "@/domain/fixtures/solids"

const probe: Tool = {
  ...createTool(),
  id: "probe",
  kind: "probe",
  diameter: 2,
  probe: { touch: "xyz", pointer: false },
}
const stock: Stock = {
  id: "alu",
  name: "Aluminium",
  material: "aluminium",
  width: 150,
  depth: 100,
  height: 5,
  color: "#888888",
}
const deviceId = "Z1:Simulator"
function setup() {
  const bare = createPlate({
    ...createPlateSetup({ stock, stockSource: "assigned", deviceId }),
    stockAnchor: [20, 30, 0],
    fixtures: [],
  })
  const kit = kitForPlate(bare)
  const anchors = {
    ...kit.factoryAnchors(deviceId),
    deviceId,
    source: "firmware-config" as const,
    fetchedAt: Date.now(),
  }
  const strategy = PROBING_STRATEGIES.find((s) => s.id === "outside-corner")!
  const { operation } = newProbingOperation(bare, probe, strategy, kit.probing!)
  const source = operation.source
  if (source.kind !== "probing" || source.task !== "origin") throw Error()
  source.params.placement = {
    kind: "anchor",
    anchorId: anchors.anchors[0].id,
    offset: [35, 115],
  }
  source.params.distance = [30, 30]
  return {
    ...bare,
    setup: { ...bare.setup, anchors },
    tools: [{ number: 9999, toolId: probe.id }],
    operations: [{ ...operation, tools: [{ local: 9999, plate: 9999 }] }],
  }
}
const plate = setup()
const connection = crypto.randomUUID()
function photograph(solids: Solid[]) {
  const kit = kitForPlate(plate)
  const camera = simulatedLens(kit.camera!)
  const stops = camera.stops!
  const { min, max } = kit.bed.bounds
  const area = { min: [min[0], min[1]], max: [max[0], max[1]] } as const
  const scene = { stock: stockBox(plate), solids }
  const pictures = stops.map((y) => simulatedPhoto(camera, scene, y))
  const photos = pictures.map(({ width, height }, i) => ({
    width,
    height,
    spindleY: stops[i],
  }))
  const mosaic = bedMosaic(camera, photos, area, 0.5)
  const view = { mosaic, area, cell: 0.5 }
  const objects = bedObjects(camera, photos, pictures, view, [])
  const clamps = clampMatches(
    {
      area,
      columns: mosaic.columns,
      rows: mosaic.rows,
      pixels: mosaicPixels(mosaic, pictures),
    },
    kit,
    0.5
  )
  return {
    camera,
    photos,
    view,
    objects,
    clamps,
    discovery: discoverBed(
      view,
      objects,
      clamps,
      mosaicPixels(mosaic, pictures),
      camera,
      photos,
      pictures
    ),
    deviceId,
    connection,
    at: Date.now(),
  }
}
test("Three simulated views, four compiled outside corners, 24 firmware contacts and one envelope", () => {
  const capture = photograph([])
  const survey = cameraSurvey(plate, [plate], [probe], capture)!
  expect(survey.report.plans).toHaveLength(4)
  expect(
    cameraSurvey(plate, [plate], [probe], {
      ...capture,
      discovery: { blanks: [{ clipped: false, openings: [{}] }] },
    })
  ).toBeNull()
  expect(
    cameraSurvey(plate, [plate], [probe], {
      ...capture,
      photos: capture.photos.slice(1),
    })
  ).toBeNull()
  expect(
    cameraSurvey(plate, [plate], [probe], {
      ...capture,
      objects: [...capture.objects, ...capture.objects],
    })
  ).toBeNull()
  const [x, y] = plate.setup.anchors.anchors[0].machinePosition
  // Deliberately different from nominal so the plan cannot pass as a measurement.
  const measurements = simulateCorners(
    survey.compiled.program.source,
    { min: [x + 20.4, y + 29.8], max: [x + 169.8, y + 130.1] },
    probe3dMachineZ(5.2, -67.17)
  )
  const token = crypto.randomUUID()
  const marks = [
    [0, 0],
    [180, 0],
    [0, 160],
    [180, 160],
    [90, 80],
  ].map((bed) => ({ bed, image: bed }))
  const calibration = calibrate(
    {
      token,
      source: "simulator",
      checkedAt: capture.at,
      orientation: 0,
      probeInspected: true,
      signalTransitionChecked: true,
      ring: 20,
      spans: Array.from({ length: 3 }, () => [18.02, 17.98]),
      marks,
    },
    {
      at: capture.at,
      simulator: true,
      state: "reviewable",
      reason: "",
      motionAuthorized: false,
      camera: survey.report,
      offer: { ...survey.report.plans[0], token },
      discovery: { ...capture.discovery!, at: capture.at, origin: [x, y] },
    }
  )
  const runId = crypto.randomUUID()
  const session = {
    ...survey,
    runId,
    tools: [probe],
    surveySource: "simulator",
    supervised: {
      id: crypto.randomUUID(),
      frame: "setup",
      connection,
      contour: true,
    },
  }
  const view = {
    kind: "ended",
    session,
    outcome: "completed",
    job: {
      id: runId,
      measurements,
      faults: [],
      startedAt: 1,
      progress: null,
    },
  } as unknown as JobViewOf<"ended">
  const recorded = collectSurvey(view)!
  const result = Receipt.parse(receipt(view, recorded, connection))
  expect(result.contour?.flatMap((c) => c.points)).toHaveLength(24)
  expect(
    envelope([result]).extras.size.map((n) => Math.round(n * 100) / 100)
  ).toEqual([149.4, 100.3, 5.2])
  const supervised = { ...session.supervised, calibration }
  const calibrated = { ...view, session: { ...view.session!, supervised } }
  const corrected = Receipt.parse(receipt(calibrated, recorded, connection))
  expect(corrected.points).toEqual(result.points)
  expect(
    envelope([corrected]).extras.size.map((n) => Math.round(n * 100) / 100)
  ).toEqual([149.42, 100.28, 5.2])
  expect(() =>
    envelope([Receipt.parse(receipt(view, recorded, null))])
  ).toThrow()
}, 20000)
test("A neighbouring fixture visible in the camera vetoes the batch", () => {
  const capture = photograph([
    { name: "clamp", min: [30, 140, 0], max: [115, 157, 6] },
  ])
  expect(capture.objects.length).toBeGreaterThan(1)
  expect(cameraSurvey(plate, [plate], [probe], capture)).toBeNull()
}, 20000)

test.each([165, 180])(
  "unknown stock: project camera islands and compare grid at right edge %i",
  (edge) => {
    const blanks: NonNullable<PhotoScene["blanks"]> = [
      {
        min: [20, 30, 0],
        max: [80, 100, 5],
        openings: [{ min: [35, 50, 0], max: [55, 70, 5] }],
      },
      {
        min: [115, 40, 0],
        max: [edge, 110, 7],
        openings: [{ min: [130, 65, 3], max: [150, 85, 7] }],
      },
    ]
    const kit = kitForPlate(plate)
    const camera = simulatedLens(kit.camera!)
    const pictures = camera.stops!.map((y) =>
      simulatedPhoto(camera, { stock: null, solids: [], blanks }, y)
    )
    const photos = pictures.map(({ width, height }, i) => ({
      width,
      height,
      spindleY: camera.stops![i],
    }))
    const { min, max } = kit.bed.bounds
    const area = { min: [min[0], min[1]], max: [max[0], max[1]] } as const
    const mosaic = bedMosaic(camera, photos, area, 0.5)
    const view = { area, mosaic, cell: 0.5 }
    const objects = bedObjects(camera, photos, pictures, view, [])
    const observed = discoverBed(
      view,
      objects,
      [],
      mosaicPixels(mosaic, pictures),
      camera,
      photos,
      pictures
    )!
    if (edge === 165)
      expect(observed.blanks.map((b) => b.openings.length)).toEqual([1, 1])
    const axis = (n: number) => Array.from({ length: n }, (_, i) => i * 5)
    const xCoordinates = axis(39),
      yCoordinates = axis(27).reverse()
    const heights = yCoordinates.map((y) =>
      xCoordinates.map((x) => {
        const p = [x, y]
        const b = blanks.find((v) => standsUnder(v, p))
        return (
          b?.openings.find((o) => standsUnder(o, p))?.min[2] ?? b?.max[2] ?? 0
        )
      })
    )
    const shared = SharedGrid.parse({
      run: crypto.randomUUID(),
      source: "simulator",
      discovery: { ...observed, at: Date.now(), origin: [-190, -190] },
      grid: {
        kind: "grid",
        range: 7,
        line: null,
        at: Date.now(),
        status: "completed",
        columns: 39,
        rows: 27,
        start: [-190, -190],
        width: 190,
        depth: 130,
        xCoordinates,
        yCoordinates,
        heights,
      },
    })
    const result = detectGrid(shared)

    expect(result.glb).toBeDefined()
    if (edge === 180) {
      expect(result.photoMatches?.some((m) => m.stockId === null)).toBe(true)
      expect(result.photoMatches?.some((m) => m.stockId === 1)).toBe(true)
      return
    }
    expect(
      result.photoMatches
        ?.map((m) => [m.stockId, m.openings?.[0]?.kind, m.openings?.[0]?.depth])
        .sort()
    ).toEqual([
      [1, "through", 5],
      [2, "blind", 4],
    ])
    shared.grid.start[0] += 100
    expect(
      detectGrid(shared).photoMatches?.every((m) => m.stockId === null)
    ).toBe(true)
  },
  20000
)

function opticalCapture(blanks: NonNullable<PhotoScene["blanks"]>) {
  const kit = kitForPlate(plate)
  const camera = simulatedLens(kit.camera!)
  const pictures = camera.stops!.map((y) =>
    simulatedPhoto(camera, { stock: null, solids: [], blanks }, y)
  )
  const photos = pictures.map(({ width, height }, i) => ({
    width,
    height,
    spindleY: camera.stops![i],
  }))
  const { min, max } = kit.bed.bounds
  const area = { min: [min[0], min[1]], max: [max[0], max[1]] } as const
  const mosaic = bedMosaic(camera, photos, area, 0.5)
  const view = { area, mosaic, cell: 0.5 }
  const objects = bedObjects(camera, photos, pictures, view, [])
  const observed = discoverBed(
    view,
    objects,
    [],
    mosaicPixels(mosaic, pictures),
    camera,
    photos,
    pictures
  )!
  return {
    ...observed,
    at: Date.now(),
    origin: [-190, -190] as [number, number],
  }
}
test("camera-only exploration of two unknown blanks on the contact simulator", () => {
  const blanks: NonNullable<PhotoScene["blanks"]> = [
    {
      min: [25, 35, 0],
      max: [90, 115, 6],
      openings: [{ min: [45, 60, 0], max: [70, 85, 6] }],
    },
    { min: [110, 45, 0], max: [150, 105, 9], openings: [] },
  ]
  const capture = opticalCapture(blanks)
  const blocked = scanSession("pair").capture({
    ...capture,
    obstacles: [{ min: [10, 23], max: [170, 28] }],
  })
  expect(blocked.status).toBe("blocked")
  expect(blocked.samples).toHaveLength(0)
  expect(blocked.glb).toBeUndefined()
  const result = scanSession("pair").capture(capture)
  expect(result.status).toBe("complete")
  expect(result.measured.map((m) => m.height).sort()).toEqual([6, 9])
  expect(result.measured.flatMap((m) => m.features)).toEqual([
    { opening: 1, kind: "through", depth: 6 },
  ])
  expect(result.samples).toHaveLength(6)
  validateGlb(result.glb!, 8000000)
  for (const fault of ["alarm", "missing", "drift"] as const) {
    const sim = scanSession("pair", fault)
    const failed = sim.capture(capture)
    expect(failed.status).toBe("stopped")
    expect(failed.samples).toHaveLength(2)
    expect(failed.measured).toEqual([])
    expect(failed.modeled).toEqual([])
    expect(failed.glb).toBeUndefined()
    expect(() => sim.point(50, 50)).toThrow()
  }
}, 20000)

test("camera-only workshop checks the floor before classifying a pocket", () => {
  const capture = opticalCapture([
    {
      min: [25, 35, 0],
      max: [90, 115, 6],
      openings: [{ min: [45, 60, 0], max: [70, 85, 6] }],
    },
    {
      min: [105, 25, 0],
      max: [160, 95, 9],
      openings: [{ min: [120, 45, 4], max: [145, 75, 9] }],
    },
    {
      min: [20, 125, 0],
      max: [75, 160, 7],
      openings: [{ min: [35, 135, 0], max: [60, 150, 7] }],
    },
  ])
  const result = scanSession("workshop").capture(capture)
  expect({ ...capture, at: 0 }).toEqual(workshop)
  expect(result.status).toBe("complete")
  expect(result.samples).toHaveLength(12)
  expect(result.plan.margin).toBe(5)
  expect(result.modeled).toEqual([1, 2, 3])
  expect(result.measured.map((m) => m.height)).toEqual([7, 6, 9])
  expect(result.measured[0].features[0]).toEqual({
    opening: 1,
    kind: "through",
    depth: 7,
  })
  const fallback = scanSession("workshop").capture({
    ...capture,
    blanks: capture.blanks.map((b) => ({ ...b, opticalZ: undefined })),
  })
  expect(fallback.status).toBe("partial")
  expect(fallback.plan.candidates[0].points).toEqual([])
  expect(result.measured[1].features[0]).toEqual({
    opening: 1,
    kind: "through",
    depth: 6,
  })
  expect(result.measured.flatMap((m) => m.features)).toContainEqual({
    opening: 1,
    kind: "blind",
    depth: 5,
  })
  validateGlb(result.glb!, 8000000)
}, 20000)
