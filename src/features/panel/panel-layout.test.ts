import { describe, expect, test } from "vitest"
import { disconnectedSnapshot } from "@/machine/contract"
import type { JobState, MachineSnapshot, Telemetry } from "@/machine/contract"
import { i18n } from "@/i18n/renderer"
import {
  commandReason,
  machineControls,
  machineState,
  machineStateText,
} from "@/features/device/machine-controls"
import {
  PANEL_JOG_STEPS,
  panelAxes,
  panelJobControl,
  panelLayout,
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

describe("controls shared by Device and Panel", () => {
  const snapshot = disconnectedSnapshot()
  const jog = { type: "jog", axis: "X", distance: -1, speedScale: 0.1 } as const
  const ready: MachineSnapshot = {
    ...snapshot,
    connection: { ...snapshot.connection, device, status: "connected" },
    availability: {
      ...snapshot.availability,
      jog: { allowed: true, deferred: false, reason: null },
      home: { allowed: false, deferred: false, reason: null },
    },
  }

  test("translates connection and firmware states, preserving an unknown state", () => {
    const fr = i18n.getFixedT("fr", "device")
    expect(machineStateText("Disconnected", fr)).toBe("Déconnecté")
    expect(machineStateText("Restarting", fr)).toBe("Redémarrage")
    expect(machineStateText("Waiting for status", fr)).toBe(
      "En attente de l’état"
    )
    expect(machineStateText("Run", fr)).toBe("En marche")
    expect(machineStateText("Calibrating", fr)).toBe("Calibrating")
  })

  test("drops stale alarm readings and distinguishes a missing device", () => {
    const alarm = {
      ...telemetry(null),
      state: "Alarm",
      receivedAt: 100,
    } as const
    const live = { ...ready, telemetry: alarm }
    expect(machineControls(live, false, 100, t)).toMatchObject({
      name: "Z1",
      stateText: "Alarm",
      variant: "destructive",
      telemetry: alarm,
    })
    expect(machineControls(live, false, 6000, t)).toMatchObject({
      name: "Z1",
      stateText: "Waiting for status",
      variant: "secondary",
      telemetry: null,
    })
    expect(machineControls(snapshot, false, 100, t)).toMatchObject({
      name: "No device connected",
      stateText: "Disconnected",
    })
  })

  test("requires both availability and a free command slot, even without limits", () => {
    const controls = machineControls(ready, false, 0, t)
    expect(controls.allowed(jog)).toBe(true)
    expect(controls.reason("home")).toBe("Unavailable.")
    expect(controls.allowed({ type: "home" })).toBe(false)
    expect(machineControls(ready, true, 0, t).allowed(jog)).toBe(false)
    expect(controls.allowed({ ...jog, distance: 0 })).toBe(false)
    expect(
      machineControls(snapshot, false, 0, t).reason("jog", {
        ...jog,
        distance: 0,
      })
    ).toBe("Connect a device first.")
  })

  test("checks reported limits only when given a command", () => {
    const limits = {
      jogMinDistance: 0.1,
      jogMaxDistance: 1,
      jogMinSpeedScale: 0.1,
      jogMaxSpeedScale: 1,
      spindleRpmMin: 1,
      spindleRpmMax: 1000,
      overrideMin: 1,
      overrideMax: 100,
    }
    const controls = machineControls({ ...ready, limits }, false, 0, t)
    expect(controls.reason("jog")).toBeNull()
    expect(controls.allowed(jog)).toBe(true)
    const tooFar = { ...jog, distance: -10 }
    expect(controls.reason("jog", tooFar)).toBe(
      "Jog distance must be 0.1–1 mm."
    )
    expect(controls.allowed(tooFar)).toBe(false)
  })
})

test("progress needs a job in both the snapshot and the view", () => {
  const snapshot = disconnectedSnapshot()
  const job = { name: "Plate" } as JobState
  const running = { kind: "running", job, session: null } as const
  const active = { ...snapshot, job }
  expect(panelLayout(snapshot, null, running, null).progress).toBeNull()
  expect(panelLayout(active, null, { kind: "idle" }, null).progress).toBeNull()
  const held = { ...running, kind: "held", wait: null } as const
  expect(panelLayout(active, null, held, null)).toMatchObject({
    showPause: false,
    showResume: true,
  })
  const reading = { ...telemetry(null), tool: 2, requestedTool: 0 }
  expect(panelLayout(active, reading, running, null)).toMatchObject({
    progress: { job, view: running },
    showPause: true,
    showResume: false,
    tool: "T2",
    requestedTool: "T0",
  })
  expect(panelLayout(snapshot, null, { kind: "idle" }, null)).toMatchObject({
    tool: "—",
    requestedTool: null,
    showPause: false,
    showResume: false,
    showStop: false,
  })
})
