import { describe, expect, test } from "vitest"
import type { ContactsMeasurement, TouchMeasurement } from "@/machine/contract"
import { bedPositionOf } from "@/app/workspace/machine-program"
import { createPlateSetup } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { probedCorners, probedStockCommand } from "./probed-stock"
import type { ProbedCorner } from "./probed-stock"
import type { OperationStage } from "./run-stages"
import type { JobSubject } from "./job-view"

// The aluminium plate's corner on a Z1 (2026-11-28): the top twice, then the left and back sides.
const contacts: ContactsMeasurement = {
  kind: "contacts",
  contacts: [
    [-185, -100, -71.9],
    [-185, -100, -71.935],
    [-190.6, -98, -73.935],
    [-190.611, -98, -73.935],
    [-187, -96.77, -73.935],
    [-187, -96.772, -73.935],
  ],
  line: null,
  at: 0,
}

const probeAtSensor: TouchMeasurement = {
  kind: "touch",
  target: "tool-sensor",
  tool: 9999,
  machine: [0, 0, -67.164],
  work: null,
  line: null,
  at: 0,
}

const stage = (
  id: string,
  { routine = "outside-corner", status = "done" } = {}
): OperationStage =>
  ({
    operation: {
      id,
      tools: [{ local: 9999, plate: 9999 }],
      source: {
        kind: "probing",
        task: "origin",
        probe: 9999,
        params: { routine, corner: "back-left", axes: "xy" },
      },
    },
    span: null,
    status,
    surface: null,
    grid: null,
    contacts,
    tools: [probeAtSensor],
  }) as unknown as OperationStage

const plate = (deviceId: string | null = null): Plate =>
  ({
    id: "plate",
    tools: [{ number: 9999, toolId: "probe" }],
    setup: {
      ...createPlateSetup({
        stock: null,
        stockSource: "unspecified",
        deviceId,
      }),
      stockAnchor: [40, 60, 0],
    },
  }) as unknown as Plate

const subject = (withBall = true): JobSubject =>
  ({
    plate: plate(),
    tools: withBall ? [{ id: "probe", diameter: 2 }] : [],
  }) as unknown as JobSubject

describe("probedCorners", () => {
  test("a done Outside corner gives its corner, where it is and the thickness", () => {
    const [found] = probedCorners(
      "job",
      [stage("corner")],
      subject(),
      new Set()
    )
    expect(found.key).toBe("job:corner")
    expect(found.plateId).toBe("plate")
    expect(found.deviceId).toBeNull()
    expect(found.corner).toBe("back-left")
    expect(found.found[0]).toBeCloseTo(-189.611, 3)
    expect(found.found[1]).toBeCloseTo(-97.772, 3)
    expect(found.height).toBeCloseTo(5.089, 3)
  })

  test("only a done Outside corner, once, with its probe's ball, sets the stock", () => {
    const stages = [
      stage("inside", { routine: "inside-corner" }),
      stage("running", { status: "active" }),
      stage("done"),
    ]
    expect(
      probedCorners("job", stages, subject(), new Set()).map((item) => item.key)
    ).toEqual(["job:done"])
    expect(
      probedCorners("job", stages, subject(), new Set(["job:done"]))
    ).toEqual([])
    expect(probedCorners("job", stages, subject(false), new Set())).toEqual([])
  })
})

describe("probedStockCommand", () => {
  const probed: ProbedCorner = {
    key: "job:corner",
    plateId: "plate",
    deviceId: null,
    corner: "back-left",
    found: [-189.611, -97.772],
    height: 5.089,
  }

  test("the corner goes where the plate's anchors put it on the bed", () => {
    const [x, y] = bedPositionOf(plate(), [-189.611, -97.772, 0]) ?? []
    expect(probedStockCommand([plate()], probed)).toEqual({
      type: "plate.probedStock",
      plateId: "plate",
      corner: "back-left",
      at: [x, y],
      height: 5.089,
    })
  })

  test("a plate gone, or set up since for another device, is left as it is", () => {
    expect(probedStockCommand([], probed)).toBeNull()
    expect(probedStockCommand([plate("other-device")], probed)).toBeNull()
  })
})
