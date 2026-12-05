import { describe, expect, test } from "vitest"
import { disconnectedSnapshot } from "@/machine/contract"
import type { MachineSnapshot, Telemetry } from "@/machine/contract"
import { i18n } from "@/i18n/renderer"
import { commandReason, machineState } from "@/features/device/machine-controls"
import {
  PANEL_JOG_STEPS,
  panelAxes,
  panelJobControl,
  panelShowsStop,
  panelTimeLeft,
} from "./panel-layout"

const t = i18n.getFixedT("en", "device")
const device = { name: "Z1", host: "127.0.0.1", port: 2222, model: "Z1" }
const telemetry = (work: Telemetry["work"]) =>
  ({ state: "Run", work }) as Telemetry

describe("the Panel's job control", () => {
  test("offers Pause while the program runs and Resume while it waits", () => {
    expect(panelJobControl("running")).toBe("pause")
    for (const kind of [
      "waiting-review",
      "paused-before-operation",
      "paused-program",
      "held",
    ] as const)
      expect(panelJobControl(kind)).toBe("resume")
  })

  test("never offers Run, nor anything else beside Stop", () => {
    for (const kind of [
      "idle",
      "transferring",
      "waiting-tool",
      "finishing",
      "ended",
    ] as const)
      expect(panelJobControl(kind)).toBeNull()
  })
})

describe("the Panel's axes", () => {
  test("shows X, Y and Z, unknown without a position", () => {
    expect(panelAxes(null)).toEqual([
      { axis: "X", value: null },
      { axis: "Y", value: null },
      { axis: "Z", value: null },
    ])
  })

  test("adds A only when the machine reports it", () => {
    const at = { x: 1, y: 2, z: 3, b: null }
    expect(panelAxes(telemetry({ ...at, a: null })).map((a) => a.axis)).toEqual(
      ["X", "Y", "Z"]
    )
    expect(panelAxes(telemetry({ ...at, a: 0 }))).toEqual([
      { axis: "X", value: 1 },
      { axis: "Y", value: 2 },
      { axis: "Z", value: 3 },
      { axis: "A", value: 0 },
    ])
  })
})

describe("the machine's state and command reasons", () => {
  const snapshot = disconnectedSnapshot()
  const connected = (restarting: boolean) =>
    ({
      connection: { ...snapshot.connection, device, restarting },
    }) as Pick<MachineSnapshot, "connection">

  test("names why there is no telemetry state yet", () => {
    expect(machineState(snapshot, null)).toBe("Disconnected")
    expect(
      machineState(
        { connection: { ...snapshot.connection, restarting: true } },
        null
      )
    ).toBe("Restarting")
    expect(machineState(connected(true), null)).toBe("Waiting for status")
    expect(machineState(connected(false), telemetry(null))).toBe("Run")
  })

  test("hides Stop without a machine, restarting included, and shows it with one", () => {
    const restarting = { ...snapshot.connection, restarting: true }
    expect(panelShowsStop(snapshot)).toBe(false)
    expect(panelShowsStop({ connection: restarting })).toBe(false)
    expect(panelShowsStop(connected(false))).toBe(true)
  })

  test("takes the reason from availability, then from the command's range", () => {
    expect(commandReason(snapshot, "jog", undefined, t)).toBe(
      "Connect a device first."
    )
    const open = {
      ...snapshot,
      availability: {
        ...snapshot.availability,
        jog: { allowed: true, deferred: false, reason: null },
      },
    }
    expect(commandReason(open, "jog", undefined, t)).toBeNull()
    expect(
      commandReason(
        open,
        "jog",
        { type: "jog", axis: "X", distance: Number.NaN, speedScale: 0.1 },
        t
      )
    ).toBe("Enter a value within the allowed range.")
  })
})

test("the Panel shows the time left of a followed job, never the whole plan's", () => {
  const eta = { seconds: 90, toolChanges: 0, remaining: true }
  expect(panelTimeLeft(eta)).toBe(eta)
  expect(panelTimeLeft({ ...eta, remaining: false })).toBeNull()
  expect(panelTimeLeft(null)).toBeNull()
})

test("the Panel jogs in steps of 0.1, 1 and 10 mm", () => {
  expect(PANEL_JOG_STEPS).toEqual([0.1, 1, 10])
})
