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
import { Receipt } from "@/platform/contract/probe-review"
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
