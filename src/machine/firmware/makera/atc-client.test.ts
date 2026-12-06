import { describe, expect, it } from "vitest"
import type { Clock, TimerHandle } from "../../core/ports.ts"
import { AtcClient } from "./atc-client.ts"
import {
  actionReason,
  actionTimeout,
  parseParameter,
  parseStatus,
  readSettings,
  verifiesAction,
} from "./atc-protocol.ts"
import type { AtcSettings, AtcStatus } from "./atc-protocol.ts"

const settings: AtcSettings = {
  openSteps: 800,
  speed: 1600,
  accel: 4000,
  homeSpeed: 400,
  homeMaxSteps: 1200,
  homeBackoffMax: 100,
  homeOvertravel: 20,
  moveTimeoutMs: 3000,
  openSensorEnabled: true,
}

const closed: AtcStatus = {
  state: "CLOSED",
  position: 0,
  target: 0,
  home: true,
  openSensor: false,
  motor: false,
  fault: null,
}

const params = {
  open_steps: 800,
  speed: 1600,
  accel: 4000,
  home_speed: 400,
  home_max_steps: 1200,
  home_backoff_max: 100,
  home_overtravel: 20,
  move_timeout_ms: 3000,
  open_sensor_enabled: 1,
}

const closedLine =
  "state=CLOSED pos=0 target=0 home=1 open_sensor=0 motor=off fault=none"
const openLine =
  "state=OPEN pos=800 target=800 home=0 open_sensor=1 motor=on fault=none"
const unhomedLine =
  "state=UNHOMED pos=0 target=0 home=1 open_sensor=0 motor=off fault=none"
const faultLine =
  "state=FAULT pos=0 target=0 home=0 open_sensor=0 motor=off fault=POSITION_LOST"

function harness() {
  let now = 0
  let next = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  const clock: Clock = {
    now: () => now,
    setTimeout(callback, milliseconds) {
      timers.set(++next, { at: now + milliseconds, callback })
      return { timer: next }
    },
    clearTimeout(handle: TimerHandle | null | undefined) {
      if (handle) timers.delete(Number(handle.timer))
    },
  }
  const sent: string[] = []
  const client = new AtcClient(
    clock,
    (line) => sent.push(line),
    () => {}
  )
  const receive = (line: string) =>
    client.receive(new TextEncoder().encode(line))
  const reply = (line: string) => receive(line + "\n")
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      const first = [...timers.entries()]
        .sort((a, b) => a[1].at - b[1].at)
        .at(0)
      if (!first || first[1].at > end) break
      const [id, timer] = first
      now = timer.at
      timers.delete(id)
      timer.callback()
    }
    now = end
  }
  const id = () => sent.at(-1)?.split(" ")[0]
  const hello = () => reply("HELLO atc-z1 fw=dev reset=power state=UNHOMED")
  const get = () => {
    const queryId = id()
    for (const [key, value] of Object.entries(params))
      reply(`PARAM ${key}=${value} default=0 min=0 max=10000`)
    reply(`DONE ${queryId} GET`)
  }
  const status = (line: string) => reply(`DONE ${id()} STATUS ${line}`)
  const start = (line = unhomedLine) => {
    client.connected()
    hello()
    get()
    status(line)
  }
  return {
    client,
    sent,
    receive,
    reply,
    advance,
    id,
    hello,
    get,
    status,
    start,
  }
}

describe("ATC wire protocol", () => {
  it("parses exact telemetry and rejects malformed contacts", () => {
    expect(parseStatus(closedLine)).toEqual(closed)
    expect(parseStatus(openLine)).toEqual({
      state: "OPEN",
      position: 800,
      target: 800,
      home: false,
      openSensor: true,
      motor: true,
      fault: null,
    })
    expect(parseStatus(faultLine)?.fault).toBe("POSITION_LOST")
    expect(parseStatus(closedLine.replace("home=1", "home=2"))).toBeNull()
    expect(
      parseParameter("PARAM speed=1600 default=1600 min=1 max=5000")
    ).toEqual(["speed", 1600])
    expect(parseParameter("PARAM speed=bad")).toBeNull()
  })

  it("derives deadlines from live settings", () => {
    expect(actionTimeout("OPEN", settings, closed)).toBe(5900)
    expect(actionTimeout("CLOSE", settings, { ...closed, position: 800 })).toBe(
      5900
    )
    expect(actionTimeout("HOME", settings, closed)).toBe(15463)
    expect(actionTimeout("STOP", settings, closed)).toBe(2000)
    expect(actionTimeout("CLEAR", settings, closed)).toBe(2000)
  })
})

describe("ATC session over an in-memory transport", () => {
  it("waits for HELLO and reads settings and status without moving", () => {
    const h = harness()
    h.client.connected()
    h.advance(1200)
    expect(h.sent).toEqual([])
    h.receive("boot loader\r\nHELLO atc-z1 fw=dev ")
    h.receive("reset=power state=UNHOMED\r\n")
    expect(h.sent).toEqual(["1 GET\n"])
    h.get()
    h.status(unhomedLine)
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n"])
    expect(h.client.snapshot()).toEqual({
      connected: true,
      status: { ...closed, state: "UNHOMED" },
      pending: null,
      error: null,
      positionLost: true,
    })
    expect(h.client.reason("OPEN")).toBe(
      "Home the actuator before using this control."
    )
    expect(h.client.reason("HOME")).toBeNull()
  })

  it("identifies a bridge without HELLO using one PING", () => {
    const h = harness()
    h.client.connected()
    h.advance(1600)
    expect(h.sent).toEqual(["1 PING\n"])
    h.reply("DONE 1 PING atc-z1 fw=dev")
    h.get()
    h.status(openLine)
    expect(h.sent).toEqual(["1 PING\n", "2 GET\n", "3 STATUS\n"])
    expect(h.client.reason("CLOSE")).toBeNull()
  })

  it("matches ACK and DONE, then verifies HOME, OPEN and CLOSE from fresh STATUS", async () => {
    const h = harness()
    h.start()
    const home = h.client.execute("HOME")
    expect(h.sent.at(-1)).toBe("3 HOME\n")
    h.reply("ACK 999 HOME")
    h.reply("DONE 999 HOME pos=0")
    h.reply("ACK 3 HOME")
    h.advance(400)
    expect(h.sent.at(-1)).toBe("4 STATUS\n")
    h.reply("DONE 3 HOME pos=0")
    expect(h.sent.at(-1)).toBe("5 STATUS\n")
    h.reply(`DONE 4 STATUS ${closedLine}`)
    expect(h.client.snapshot().pending).toBe("HOME")
    h.status(closedLine)
    await home
    expect(h.client.snapshot().positionLost).toBe(false)
    const open = h.client.execute("OPEN")
    h.reply("ACK 6 OPEN")
    h.reply("DONE 6 OPEN pos=800")
    h.status(openLine)
    await open
    expect(h.client.snapshot().status?.state).toBe("OPEN")
    const close = h.client.execute("CLOSE")
    h.reply("ACK 8 CLOSE")
    h.reply("DONE 8 CLOSE pos=0")
    h.status(closedLine)
    await close
    expect(h.client.snapshot().status).toEqual(closed)
    expect(h.sent).toEqual([
      "1 GET\n",
      "2 STATUS\n",
      "3 HOME\n",
      "4 STATUS\n",
      "5 STATUS\n",
      "6 OPEN\n",
      "7 STATUS\n",
      "8 CLOSE\n",
      "9 STATUS\n",
    ])
  })

  it("STOP preempts a move and never resends it", async () => {
    const h = harness()
    h.start(closedLine)
    const open = h.client.execute("OPEN")
    const failed = expect(open).rejects.toThrow("Interrupted by Stop.")
    h.reply("ACK 3 OPEN")
    const stop = h.client.execute("STOP")
    h.reply("ERR 3 STOPPED")
    h.reply("DONE 4 STOP was=moving state=UNHOMED")
    h.status(unhomedLine)
    await stop
    await failed
    expect(h.sent).toEqual([
      "1 GET\n",
      "2 STATUS\n",
      "3 OPEN\n",
      "4 STOP\n",
      "5 STATUS\n",
    ])
    expect(h.client.snapshot().positionLost).toBe(true)
  })

  it("fails a pending command and forgets its position on a reboot", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow(
      "The actuator rebooted; its position is lost."
    )
    h.reply("ACK 3 OPEN")
    h.hello()
    h.reply("DONE 3 OPEN pos=800")
    h.get()
    h.status(unhomedLine)
    await failed
    expect(h.client.snapshot().positionLost).toBe(true)
    expect(h.client.snapshot().error).toBe(
      "The actuator rebooted; its position is lost."
    )
    expect(h.sent).toEqual([
      "1 GET\n",
      "2 STATUS\n",
      "3 OPEN\n",
      "4 GET\n",
      "5 STATUS\n",
    ])
  })

  it("reports faults, and CLEAR and HOME are explicit actions", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow("POSITION_LOST")
    h.reply("ACK 3 OPEN")
    h.reply("ERR 3 POSITION_LOST pos=0")
    h.reply("EVT FAULT POSITION_LOST")
    h.status(faultLine)
    await failed
    expect(h.client.snapshot().status?.fault).toBe("POSITION_LOST")
    expect(h.client.reason("HOME")).toBe(
      "Close the collet or clear the actuator fault before homing."
    )
    const clear = h.client.execute("CLEAR")
    const id = h.id()
    h.reply(`DONE ${id} CLEAR state=UNHOMED`)
    h.status(unhomedLine)
    await clear
    expect(h.client.snapshot().positionLost).toBe(true)
    expect(h.client.reason("HOME")).toBeNull()
  })

  it("times out without a reply, does not retry and requires Stop", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow(
      "The actuator did not confirm the command."
    )
    h.reply("ACK 3 OPEN")
    for (let i = 0; i < 15; i++) {
      h.advance(400)
      if (h.sent.at(-1)?.endsWith(" STATUS\n")) h.status(closedLine)
    }
    await failed
    expect(h.sent.filter((line) => line.endsWith(" OPEN\n"))).toEqual([
      "3 OPEN\n",
    ])
    expect(h.client.reason("HOME")).toBe(
      "Stop the actuator before using this control."
    )
  })

  it("fails if DONE arrives without ACK or if the contacts contradict DONE", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow(
      "The actuator did not acknowledge the move."
    )
    h.reply("DONE 3 OPEN pos=800")
    await failed
    const other = harness()
    other.start(closedLine)
    const open = other.client.execute("OPEN")
    const refused = expect(open).rejects.toThrow(
      "Actuator telemetry did not confirm the command."
    )
    other.reply("ACK 3 OPEN")
    other.reply("DONE 3 OPEN pos=800")
    other.status(openLine.replace("open_sensor=1", "open_sensor=0"))
    await refused
  })
})

describe("ATC admission and telemetry evidence", () => {
  it("requires the live parameters and validates their boundaries", () => {
    const values = new Map(Object.entries(params))
    expect(readSettings(values)).toEqual(settings)
    for (const key of Object.keys(params)) {
      const missing = new Map(values)
      missing.delete(key)
      expect(readSettings(missing)).toBeNull()
      const invalid = new Map(values)
      invalid.set(key, -1)
      expect(readSettings(invalid)).toBeNull()
    }
    const zero = new Map(values)
    zero.set("home_backoff_max", 0)
    zero.set("home_overtravel", 0)
    zero.set("open_sensor_enabled", 0)
    expect(readSettings(zero)).toEqual({
      ...settings,
      homeBackoffMax: 0,
      homeOvertravel: 0,
      openSensorEnabled: false,
    })
  })

  it("admits only controls appropriate to the reported state and contacts", () => {
    const open = parseStatus(openLine)!
    const fault = parseStatus(faultLine)!
    expect(actionReason("OPEN", closed, settings)).toBeNull()
    expect(actionReason("OPEN", { ...closed, home: false }, settings)).toBe(
      "Home the actuator before opening the collet."
    )
    expect(actionReason("OPEN", open, settings)).toBe(
      "Home the actuator before opening the collet."
    )
    expect(actionReason("CLOSE", open, settings)).toBeNull()
    expect(actionReason("CLOSE", closed, settings)).toBe(
      "The collet is not open."
    )
    expect(actionReason("CLEAR", fault, settings)).toBeNull()
    expect(actionReason("CLEAR", closed, settings)).toBe(
      "No actuator fault to clear."
    )
    expect(actionReason("STOP", fault, settings)).toBeNull()
    const pressed = { ...closed, openSensor: true }
    expect(actionReason("HOME", pressed, settings)).toBe(
      "The collet open switch is pressed."
    )
    expect(
      actionReason("HOME", pressed, { ...settings, openSensorEnabled: false })
    ).toBeNull()
  })

  it("requires exact post-command evidence", () => {
    const open = parseStatus(openLine)!
    expect(verifiesAction("HOME", closed, settings)).toBe(true)
    expect(verifiesAction("HOME", open, settings)).toBe(false)
    expect(verifiesAction("CLOSE", { ...closed, position: 1 }, settings)).toBe(
      false
    )
    expect(verifiesAction("CLOSE", { ...closed, home: false }, settings)).toBe(
      false
    )
    expect(
      verifiesAction("CLOSE", { ...closed, fault: "POSITION_LOST" }, settings)
    ).toBe(false)
    expect(verifiesAction("OPEN", open, settings)).toBe(true)
    expect(verifiesAction("OPEN", open, null)).toBe(false)
    expect(verifiesAction("OPEN", closed, settings)).toBe(false)
    expect(verifiesAction("OPEN", { ...open, position: 799 }, settings)).toBe(
      false
    )
    expect(verifiesAction("OPEN", { ...open, home: true }, settings)).toBe(
      false
    )
    expect(
      verifiesAction("OPEN", { ...open, fault: "POSITION_LOST" }, settings)
    ).toBe(false)
    expect(
      verifiesAction(
        "OPEN",
        { ...open, openSensor: false },
        { ...settings, openSensorEnabled: false }
      )
    ).toBe(true)
    const fault = parseStatus(faultLine)!
    const unhomed = parseStatus(unhomedLine)!
    expect(verifiesAction("STOP", fault, settings)).toBe(true)
    expect(verifiesAction("STOP", unhomed, settings)).toBe(true)
    expect(verifiesAction("STOP", closed, settings)).toBe(false)
    expect(verifiesAction("STOP", { ...unhomed, motor: true }, settings)).toBe(
      false
    )
    expect(verifiesAction("CLEAR", unhomed, settings)).toBe(true)
    expect(verifiesAction("CLEAR", fault, settings)).toBe(false)
    expect(
      verifiesAction("CLEAR", { ...unhomed, fault: "POSITION_LOST" }, settings)
    ).toBe(false)
    expect(verifiesAction("CLEAR", { ...unhomed, motor: true }, settings)).toBe(
      false
    )
  })
})
