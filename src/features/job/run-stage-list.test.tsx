import { describe, expect, test } from "vitest"
import type { ContactsMeasurement, TouchMeasurement } from "@/machine/contract"
import { createPlateSetup } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import type { OriginParams } from "@/domain/probing/tasks/origin/params"
import { probe3dFacts } from "./run-stage-list"
import type { OperationStage } from "./run-stages"
import type { JobT } from "./job-view"

const t = ((key: string) => key) as unknown as JobT

const params = {
  routine: "outside-corner",
  corner: "back-left",
  axes: "xy",
} as unknown as OriginParams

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

const stage = (tools: TouchMeasurement[]): OperationStage =>
  ({
    operation: {
      id: "corner",
      source: { kind: "probing", task: "origin", probe: 9999, params },
    },
    span: null,
    status: "done",
    surface: null,
    grid: null,
    contacts,
    tools,
  }) as unknown as OperationStage

const plate = {
  setup: {
    ...createPlateSetup({ stock: null, stockSource: "unspecified" }),
    stockAnchor: [40, 60, 0],
  },
} as unknown as Plate

const thickness = (tools: TouchMeasurement[], routine = params.routine) =>
  probe3dFacts({ ...params, routine }, 2, contacts, stage(tools), plate, t)
    .facts.filter((fact) => fact.label === "facts.stockHeight")
    .map((fact) => fact.value)

describe("a 3D probing routine's facts", () => {
  test("the corner's card shows the stock's measured thickness", () => {
    expect(thickness([probeAtSensor])).toEqual(["5.089 mm"])
  })

  test("without the probe measured at the sensor, the card says the thickness was not measured", () => {
    expect(thickness([])).toEqual(["facts.stockHeightUnmeasured"])
  })

  test("a routine other than the outside corner shows no thickness", () => {
    expect(thickness([probeAtSensor], "pocket-center")).toEqual([])
  })
})
