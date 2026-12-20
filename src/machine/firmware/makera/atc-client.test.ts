import { describe, expect, it } from "vitest"
import type { Clock, TimerHandle } from "../../core/ports.ts"
import { AtcClient } from "./atc-client.ts"
import type { AtcLinkState } from "./atc-client.ts"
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

// Replies and the simulated clock are synchronous. If a promise remains pending
// at the next event-loop turn, report an assertion failure rather than a test timeout.
async function settled<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Actuator command did not settle.")),
          0
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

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
  const changes: AtcLinkState[] = []
  let writeError = false
  const client = new AtcClient(
    clock,
    (line) => {
      if (writeError) throw new Error("transport closed")
      sent.push(line)
    },
    (state) => changes.push(state)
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
    changes,
    timers,
    // A real host callback can run late; preserve its scheduled instant for normal advance.
    fireNextAt: (time: number) => {
      const first = [...timers.entries()]
        .sort((a, b) => a[1].at - b[1].at)
        .at(0)
      if (!first) throw new Error("No scheduled callback")
      now = time
      timers.delete(first[0])
      first[1].callback()
    },
    breakTransport: () => {
      writeError = true
    },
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
    expect(actionTimeout("STOP", null, null)).toBe(2000)
    expect(actionTimeout("CLEAR", null, null)).toBe(2000)
    expect(() => actionTimeout("OPEN", null, closed)).toThrow(
      "Waiting for actuator status."
    )
    expect(() => actionTimeout("CLOSE", settings, null)).toThrow(
      "Waiting for actuator status."
    )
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
    await settled(home)
    expect(h.client.snapshot().positionLost).toBe(false)
    const open = h.client.execute("OPEN")
    h.reply("ACK 6 OPEN")
    h.reply("DONE 6 OPEN pos=800")
    h.status(openLine)
    await settled(open)
    expect(h.client.snapshot().status?.state).toBe("OPEN")
    const close = h.client.execute("CLOSE")
    h.reply("ACK 8 CLOSE")
    h.reply("DONE 8 CLOSE pos=0")
    h.status(closedLine)
    await settled(close)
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
    await settled(stop)
    await settled(failed)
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
    await settled(failed)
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
    await settled(failed)
    expect(h.client.snapshot().status?.fault).toBe("POSITION_LOST")
    expect(h.client.reason("HOME")).toBe(
      "Close the collet or clear the actuator fault before homing."
    )
    const clear = h.client.execute("CLEAR")
    const id = h.id()
    h.reply(`DONE ${id} CLEAR state=UNHOMED`)
    h.status(unhomedLine)
    await settled(clear)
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
    await settled(failed)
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
    await settled(failed)
    const other = harness()
    other.start(closedLine)
    const open = other.client.execute("OPEN")
    const refused = expect(open).rejects.toThrow(
      "Actuator telemetry did not confirm the command."
    )
    other.reply("ACK 3 OPEN")
    other.reply("DONE 3 OPEN pos=800")
    other.status(openLine.replace("open_sensor=1", "open_sensor=0"))
    await settled(refused)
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

describe("ATC protocol boundaries", () => {
  it("accepts every state and signed, distinct positions without confusing the fields", () => {
    const states: AtcStatus["state"][] = [
      "UNHOMED",
      "HOMING",
      "CLOSED",
      "OPENING",
      "OPEN",
      "CLOSING",
      "FAULT",
    ]
    for (const state of states) {
      expect(
        parseStatus(
          `state=${state} pos=-123 target=456 home=0 open_sensor=1 motor=on fault=LIMIT_SWITCH`
        )
      ).toEqual({
        state,
        position: -123,
        target: 456,
        home: false,
        openSensor: true,
        motor: true,
        fault: "LIMIT_SWITCH",
      })
    }
    expect(
      parseStatus(closedLine.replace("target=0", "target=-123"))?.target
    ).toBe(-123)
    expect(
      parseStatus(closedLine.replace("pos=0", "pos=9007199254740991"))?.position
    ).toBe(Number.MAX_SAFE_INTEGER)
    expect(
      parseStatus(closedLine.replace("pos=0", "pos=9007199254740992"))
    ).toBeNull()
    expect(
      parseStatus(closedLine.replace("target=0", "target=-9007199254740992"))
    ).toBeNull()
  })

  it("rejects malformed, incomplete or extended status frames", () => {
    const replacements = [
      ["state=CLOSED", "state=UNKNOWN"],
      ["state=CLOSED", "state="],
      ["state=CLOSED", "state=closed"],
      ["state=CLOSED", "state=CLOSE"],
      ["pos=0", "pos="],
      ["pos=0", "pos=+0"],
      ["pos=0", "pos=-"],
      ["pos=0", "pos=0.1"],
      ["pos=0", "pos=x"],
      ["target=0", "target="],
      ["target=0", "target=+0"],
      ["target=0", "target=-"],
      ["target=0", "target=0.1"],
      ["target=0", "target=x"],
      ["home=1", "home=00"],
      ["home=1", "home=2"],
      ["home=1", "home="],
      ["home=1", "home=x"],
      ["open_sensor=0", "open_sensor=2"],
      ["open_sensor=0", "open_sensor=00"],
      ["open_sensor=0", "open_sensor="],
      ["open_sensor=0", "open_sensor=x"],
      ["motor=off", "motor=OFF"],
      ["motor=off", "motor="],
      ["motor=off", "motor=0"],
      ["fault=none", "fault="],
      ["fault=none", "fault=unknown"],
      ["fault=none", "fault=F1"],
      ["fault=none", "fault=F-X"],
      ["fault=none", "fault=F X"],
      [" pos=", "  pos="],
      [" pos=", "pos="],
      [" target=", "target="],
      [" home=", "home="],
      [" open_sensor=", "open_sensor="],
      [" motor=", "motor="],
      [" fault=", "fault="],
    ]
    for (const [from, to] of replacements)
      expect(parseStatus(closedLine.replace(from, to)), to).toBeNull()
    for (const line of [
      " " + closedLine,
      closedLine + " extra",
      "",
      "telemetry " + closedLine,
    ])
      expect(parseStatus(line), line).toBeNull()
  })

  it("checks parameter grammar, signs and safe integer boundaries", () => {
    expect(
      parseParameter("PARAM offset_x=-100 default=-20 min=-200 max=300")
    ).toEqual(["offset_x", -100])
    expect(
      parseParameter("PARAM z=9007199254740991 default=0 min=0 max=1")
    ).toEqual(["z", Number.MAX_SAFE_INTEGER])
    expect(parseParameter("PARAM _=0 default=0 min=0 max=0")).toEqual(["_", 0])
    const line = "PARAM speed=10 default=20 min=30 max=40"
    for (const part of ["speed=10", "default=20", "min=30", "max=40"]) {
      const field = part.split("=")[0]
      for (const value of ["", "-", "+10", "x", "1.5"])
        expect(
          parseParameter(line.replace(part, field + "=" + value))
        ).toBeNull()
    }
    for (const invalid of [
      "PARAM SPEED=10",
      "PARAM s1=10",
      "PARAM s-=10",
      "PARAM =10",
      "PARAM  speed=10",
      "PARAMspeed=10",
    ])
      expect(parseParameter(line.replace("PARAM speed=10", invalid))).toBeNull()
    for (const bad of [
      line + " x",
      "x " + line,
      line.replace("speed=10", "speed=9007199254740992"),
    ])
      expect(parseParameter(bad)).toBeNull()
  })

  it("rejects zero for strictly positive settings, allows zero distances and only a binary sensor flag", () => {
    const positive = [
      "open_steps",
      "speed",
      "accel",
      "home_speed",
      "home_max_steps",
      "move_timeout_ms",
    ]
    for (const key of positive) {
      const values = new Map(Object.entries(params))
      values.set(key, 0)
      expect(readSettings(values), key).toBeNull()
    }
    const values = new Map(Object.entries(params))
    values.set("open_sensor_enabled", 2)
    expect(readSettings(values)).toBeNull()
  })

  it("caps homing speed, rounds phases upward and uses absolute distance in both directions", () => {
    const custom = {
      ...settings,
      speed: 500,
      homeSpeed: 1000,
      accel: 3000,
      homeBackoffMax: 1,
      homeMaxSteps: 3,
      homeOvertravel: 2,
      moveTimeoutMs: 17,
    }
    // ceil(2 + 166.666...) + ceil(6 + 166.666...) + ceil(4 + 166.666...) + 3*17 + 2000.
    expect(actionTimeout("HOME", custom, closed)).toBe(2564)
    expect(actionTimeout("OPEN", settings, { ...closed, position: 1600 })).toBe(
      5900
    )
    expect(
      actionTimeout("CLOSE", settings, { ...closed, position: -800 })
    ).toBe(5900)
    expect(actionTimeout("OPEN", settings, { ...closed, position: 800 })).toBe(
      5400
    )
  })

  it("requires the closed state even with convincing contacts and admits both permitted home states", () => {
    expect(
      verifiesAction("CLOSE", { ...closed, state: "UNHOMED" }, settings)
    ).toBe(false)
    expect(actionReason("HOME", closed, settings)).toBeNull()
    expect(
      actionReason("HOME", { ...closed, state: "UNHOMED" }, settings)
    ).toBeNull()
    expect(actionReason("HOME", { ...closed, state: "OPEN" }, settings)).toBe(
      "Close the collet or clear the actuator fault before homing."
    )
    expect(
      verifiesAction(
        "OPEN",
        { ...parseStatus(openLine)!, openSensor: false },
        settings
      )
    ).toBe(false)
  })
})

describe("ATC link lifecycle and wire boundaries", () => {
  it("never sends or interprets a command on a disconnected link", async () => {
    const h = harness()
    expect(h.client.snapshot()).toEqual({
      connected: false,
      status: null,
      pending: null,
      error: null,
      positionLost: true,
    })
    expect(h.client.reason("STOP")).toBe("Connect the actuator first.")
    await settled(
      expect(h.client.execute("STOP")).rejects.toThrow(
        "Connect the actuator first."
      )
    )
    h.hello()
    h.advance(5000)
    expect(h.sent).toEqual([])
    expect(h.changes).toEqual([])
    expect(h.timers.size).toBe(0)
  })

  it("reports all externally visible state transitions and stops polling after disconnect", async () => {
    const h = harness()
    h.start(closedLine)
    expect(h.changes).toEqual([
      {
        connected: true,
        status: null,
        pending: null,
        error: null,
        positionLost: true,
      },
      {
        connected: true,
        status: closed,
        pending: null,
        error: null,
        positionLost: false,
      },
    ])
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow("link gone")
    expect(h.changes.at(-1)).toEqual({
      connected: true,
      status: closed,
      pending: "OPEN",
      error: null,
      positionLost: false,
    })
    expect(h.client.reason("CLOSE")).toBe("An actuator command is in progress.")
    h.client.disconnected("link gone")
    await settled(failed)
    expect(h.client.snapshot()).toEqual({
      connected: false,
      status: null,
      pending: null,
      error: "link gone",
      positionLost: true,
    })
    expect(h.changes.at(-1)).toEqual(h.client.snapshot())
    expect(h.timers.size).toBe(0)
    h.advance(10000)
    h.hello()
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n", "3 OPEN\n"])
  })

  it("waits for the fourth poll, times out the PING at exactly two seconds, and ignores unrelated replies", () => {
    const h = harness()
    h.client.connected()
    h.advance(1599)
    expect(h.sent).toEqual([])
    expect(h.client.reason("HOME")).toBe("Waiting for actuator status.")
    h.advance(1)
    expect(h.sent).toEqual(["1 PING\n"])
    h.reply("ACK 1 PING")
    h.reply("DONE 2 PING atc-z1 fw=dev")
    h.reply("DONE 1 GET")
    h.advance(1999)
    expect(h.sent).toEqual(["1 PING\n"])
    expect(h.client.snapshot().error).toBeNull()
    h.advance(1)
    expect(h.client.snapshot().error).toBe("The actuator did not answer.")
    expect(h.timers.size).toBe(0)
    expect(h.client.reason("STOP")).toBe("Connect the actuator first.")
  })

  it("disconnects on unexpected identity, protocol error, incomplete settings, invalid status and failed writes", async () => {
    const identity = harness()
    identity.client.connected()
    identity.advance(1600)
    identity.reply("DONE 1 PING another-device fw=dev")
    expect(identity.client.snapshot().error).toBe(
      "Unexpected actuator identity."
    )
    const error = harness()
    error.client.connected()
    error.hello()
    error.reply("ERR 1 BAD_GET")
    expect(error.client.snapshot().error).toBe("BAD_GET")
    const global = harness()
    global.client.connected()
    global.reply("ERR - OVERFLOW")
    expect(global.client.snapshot().error).toBe("OVERFLOW")
    const incomplete = harness()
    incomplete.client.connected()
    incomplete.hello()
    incomplete.reply("DONE 1 GET")
    expect(incomplete.client.snapshot().error).toBe(
      "Incomplete actuator settings."
    )
    const invalid = harness()
    invalid.client.connected()
    invalid.hello()
    invalid.get()
    invalid.status("not status")
    expect(invalid.client.snapshot().error).toBe("Invalid actuator status.")
    const write = harness()
    write.start(closedLine)
    write.breakTransport()
    await settled(
      expect(write.client.execute("OPEN")).rejects.toThrow(
        "Could not write to the actuator."
      )
    )
    expect(write.client.snapshot().connected).toBe(false)
    expect(write.timers.size).toBe(0)
  })

  it("parses fragmented CRLF and discards whole oversized and non-ASCII lines", () => {
    const h = harness()
    h.client.connected()
    const hello = "HELLO atc-z1 fw=dev reset=power state=UNHOMED"
    h.reply("x".repeat(256) + hello)
    h.reply("é" + hello)
    h.reply("HELLO atc-z1 fw=dev reset=power state=CLOSED")
    h.reply("HELLO other fw=dev reset=power state=UNHOMED")
    expect(h.sent).toEqual([])
    const prefix = "HELLO atc-z1 fw="
    const suffix = " reset=power state=UNHOMED"
    const exact =
      prefix + "x".repeat(256 - prefix.length - suffix.length) + suffix
    // A valid 256-byte prefix must not be interpreted when trailing bytes are discarded.
    h.reply(exact + "x")
    expect(h.sent).toEqual([])
    // The oversized line must still be a grammatically valid HELLO, apart from its size.
    h.reply(prefix + "x".repeat(257 - prefix.length - suffix.length) + suffix)
    // Non-ASCII inside a firmware version would otherwise satisfy the HELLO grammar.
    h.reply(prefix + "é" + suffix)
    expect(h.sent).toEqual([])
    h.receive(exact.slice(0, 100))
    h.receive(exact.slice(100) + "\r")
    expect(h.sent).toEqual([])
    h.receive("\n")
    expect(h.sent).toEqual(["1 GET\n"])
  })

  it("discards subsequent bytes of a corrupt frame and accepts the highest ASCII byte", () => {
    const h = harness()
    h.client.connected()
    h.receive("HELLO atc-z1 fw=é")
    const buffered = Reflect.get(h.client, "line")
    h.receive("dev reset=power state=UNHOMED")
    expect(Reflect.get(h.client, "line")).toBe(buffered)
    h.receive("\n")
    expect(h.sent).toEqual([])
    h.reply(
      "HELLO atc-z1 fw=" +
        String.fromCharCode(127) +
        " reset=power state=UNHOMED"
    )
    expect(h.sent).toEqual(["1 GET\n"])
  })

  it("reissues only read-only heartbeat queries and preserves the original response deadline", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow("The actuator did not answer.")
    h.reply("ACK 3 OPEN")
    h.advance(399)
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n", "3 OPEN\n"])
    h.advance(1)
    expect(h.sent.at(-1)).toBe("4 STATUS\n")
    h.advance(400)
    expect(h.sent.at(-1)).toBe("5 STATUS\n")
    h.reply(`DONE 4 STATUS ${closedLine}`)
    h.advance(1599)
    expect(h.client.snapshot().error).toBeNull()
    h.advance(1)
    await settled(failed)
    expect(h.client.snapshot().connected).toBe(false)
    expect(h.sent).toEqual([
      "1 GET\n",
      "2 STATUS\n",
      "3 OPEN\n",
      "4 STATUS\n",
      "5 STATUS\n",
      "6 STATUS\n",
      "7 STATUS\n",
      "8 STATUS\n",
    ])
  })

  it("verifies Stop even while settings are unknown and resumes identification only when identified", async () => {
    const unknown = harness()
    unknown.client.connected()
    const stop = unknown.client.execute("STOP")
    unknown.reply("DONE 1 STOP")
    unknown.status(unhomedLine)
    await settled(stop)
    expect(unknown.sent).toEqual(["1 STOP\n", "2 STATUS\n"])
    expect(unknown.client.snapshot().positionLost).toBe(true)
    const identified = harness()
    identified.client.connected()
    identified.hello()
    const other = identified.client.execute("STOP")
    identified.reply("DONE 2 STOP")
    identified.status(unhomedLine)
    await settled(other)
    expect(identified.sent).toEqual([
      "1 GET\n",
      "2 STOP\n",
      "3 STATUS\n",
      "4 GET\n",
    ])
    identified.get()
    identified.status(unhomedLine)
    expect(identified.client.reason("HOME")).toBeNull()
  })

  it("asks status once for a fault only if the actuator is identified and settings are known", () => {
    const h = harness()
    h.client.connected()
    h.reply("EVT FAULT POSITION_LOST")
    expect(h.client.snapshot().error).toBe("POSITION_LOST")
    expect(h.sent).toEqual([])
    h.hello()
    h.reply("EVT FAULT LIMIT_SWITCH")
    expect(h.sent).toEqual(["1 GET\n"])
    h.get()
    h.status(closedLine)
    h.reply("EVT FAULT LIMIT_SWITCH")
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n", "3 STATUS\n"])
    h.status(faultLine)
    expect(h.client.snapshot().status?.fault).toBe("POSITION_LOST")
  })

  it("never trusts an acknowledgment of a different action and rejects an unadmitted command", async () => {
    const h = harness()
    h.start(closedLine)
    await settled(
      expect(h.client.execute("CLOSE")).rejects.toThrow(
        "The collet is not open."
      )
    )
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow(
      "The actuator did not acknowledge the move."
    )
    await settled(
      expect(h.client.execute("HOME")).rejects.toThrow(
        "An actuator command is in progress."
      )
    )
    h.reply("ACK 3 CLOSE")
    h.reply("DONE 3 CLOSE")
    h.reply("ACK 4 OPEN")
    h.reply("DONE 3 OPEN")
    await settled(failed)
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n", "3 OPEN\n"])
  })

  it("keeps position lost after reboot even if the first status says CLOSED", () => {
    const h = harness()
    h.start(closedLine)
    h.hello()
    h.get()
    h.status(closedLine)
    expect(h.client.snapshot().positionLost).toBe(true)
    expect(h.client.reason("OPEN")).toBe(
      "Home the actuator before using this control."
    )
    expect(h.client.reason("HOME")).toBeNull()
  })

  it("does not allow numeric command identifiers to wrap", () => {
    const h = harness()
    h.client.connected()
    // Set the counter near exhaustion rather than sending a billion inert queries.
    Reflect.set(h.client, "nextId", 999999998)
    h.hello()
    expect(h.sent).toEqual(["999999998 GET\n"])
    expect(() => h.get()).toThrow("Actuator command identifiers exhausted.")
  })
})

describe("ATC mutation regression cases", () => {
  it("checks each contact or state independently", () => {
    const open = parseStatus(openLine)!
    expect(actionReason("STOP", closed, settings)).toBeNull()
    expect(actionReason("OPEN", { ...open, home: true }, settings)).toBe(
      "Home the actuator before opening the collet."
    )
    expect(
      verifiesAction("OPEN", { ...open, state: "UNHOMED" }, settings)
    ).toBe(false)
    expect(verifiesAction("CLEAR", closed, settings)).toBe(false)
  })

  it("waits exactly until the advertised HELLO deadline even on a late timer", () => {
    const h = harness()
    h.client.connected()
    h.fireNextAt(1500)
    expect(h.sent).toEqual(["1 PING\n"])
  })

  it("requires a fresh identity after the transport reconnects", () => {
    const h = harness()
    h.start(closedLine)
    h.client.disconnected("link gone")
    h.client.connected()
    h.advance(400)
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n"])
    h.advance(1200)
    expect(h.sent.at(-1)).toBe("3 PING\n")
    h.reply("DONE 3 PING atc-z1 fw=dev")
    expect(h.sent.at(-1)).toBe("4 GET\n")
  })

  it("does not schedule another callback when a polling write disconnects", () => {
    const h = harness()
    h.client.connected()
    h.breakTransport()
    h.advance(1600)
    expect(h.timers.size).toBe(0)
    expect(h.client.snapshot().error).toBe("Could not write to the actuator.")
  })

  it("ignores an already dispatched timer callback after the connection closes", () => {
    const h = harness()
    h.client.connected()
    const callback = [...h.timers.values()][0].callback
    h.client.disconnected("link gone")
    h.advance(5000)
    callback()
    expect(h.sent).toEqual([])
    expect(h.timers.size).toBe(0)
  })

  it("expires a Stop at exactly its deadline without prematurely replacing a PING", async () => {
    const h = harness()
    h.client.connected()
    const stop = h.client.execute("STOP")
    const failed = expect(stop).rejects.toThrow(
      "The actuator did not confirm the command."
    )
    expect(h.changes).toEqual([
      {
        connected: false,
        status: null,
        pending: "STOP",
        error: null,
        positionLost: true,
      },
    ])
    h.advance(1200)
    expect(h.sent).toEqual(["1 STOP\n"])
    h.advance(1599 - 1200)
    expect(h.sent).toEqual(["1 STOP\n"])
    h.advance(1)
    expect(h.sent).toEqual(["1 STOP\n", "2 PING\n"])
    h.advance(399)
    expect(h.client.snapshot().pending).toBe("STOP")
    h.advance(1)
    await settled(failed)
    expect(h.client.snapshot().positionLost).toBe(true)
  })

  it("does not replace an idle STATUS query and does not treat stale closed telemetry as a Home", () => {
    const h = harness()
    h.start(unhomedLine)
    h.advance(400)
    expect(h.sent.at(-1)).toBe("3 STATUS\n")
    h.advance(400)
    expect(h.sent.at(-1)).toBe("3 STATUS\n")
    h.status(closedLine)
    expect(h.client.snapshot().positionLost).toBe(true)
    const open = harness()
    open.start(openLine)
    expect(open.client.snapshot().positionLost).toBe(false)
  })

  it("does not expose commands when only one of settings and telemetry is available", async () => {
    const h = harness()
    h.start(closedLine)
    h.reply("EVT FAULT POSITION_LOST")
    expect(h.client.reason("HOME")).toBe("Waiting for actuator status.")
    const unknown = harness()
    unknown.client.connected()
    const stop = unknown.client.execute("STOP")
    unknown.reply("DONE 1 STOP")
    unknown.status(unhomedLine)
    await settled(stop)
    expect(unknown.client.reason("HOME")).toBe("Waiting for actuator status.")
    // A contradictory response before identification must not announce a known position.
    const rejected = harness()
    rejected.client.connected()
    const earlyStop = rejected.client.execute("STOP")
    const failed = expect(earlyStop).rejects.toThrow(
      "Actuator telemetry did not confirm the command."
    )
    rejected.reply("DONE 1 STOP")
    rejected.status(closedLine)
    await settled(failed)
    expect(rejected.changes.map((state) => state.positionLost)).toEqual([
      true,
      true,
      true,
    ])
  })

  it("rejects malformed control frames before dispatching or interpreting their suffix", () => {
    const h = harness()
    h.client.connected()
    const hello = "HELLO atc-z1 fw=dev reset=power state=UNHOMED"
    for (const bad of [
      "prefix " + hello,
      hello + " suffix",
      "prefix EVT FAULT LOST",
      "EVT FAULT LOST junk",
      "prefix ERR - LOST",
      "ERR - LOST\t",
      "ACK - LOST",
      "DONE - LOST",
    ])
      h.reply(bad)
    expect(h.sent).toEqual([])
    expect(h.client.snapshot().error).toBeNull()
  })

  it("rejects both malformed PING identity boundaries, accepts a correct identity without a reboot error", () => {
    for (const details of ["prefix atc-z1 fw=dev", "atc-z1 fw=dev suffix"]) {
      const h = harness()
      h.client.connected()
      h.advance(1600)
      h.reply(`DONE 1 PING ${details}`)
      expect(h.client.snapshot().error).toBe("Unexpected actuator identity.")
    }
    const h = harness()
    h.client.connected()
    h.advance(1600)
    h.reply("DONE 1 PING atc-z1 fw=dev")
    expect(h.client.snapshot().error).toBeNull()
    h.get()
    h.status(closedLine)
    expect(h.client.snapshot().positionLost).toBe(false)
  })

  it("treats a first HELLO during Stop as a reset and rejects the interrupted command", async () => {
    const h = harness()
    h.client.connected()
    const stop = h.client.execute("STOP")
    const failed = expect(stop).rejects.toThrow(
      "The actuator rebooted; its position is lost."
    )
    h.hello()
    await settled(failed)
    expect(h.sent).toEqual(["1 STOP\n", "2 GET\n"])
  })

  it("does not collect parameter frames from a STATUS response", async () => {
    const h = harness()
    h.client.connected()
    h.hello()
    const stop = h.client.execute("STOP")
    h.reply("DONE 2 STOP")
    for (const [key, value] of Object.entries(params))
      h.reply(`PARAM ${key}=${value} default=0 min=0 max=10000`)
    h.status(unhomedLine)
    await settled(stop)
    expect(h.sent.at(-1)).toBe("4 GET\n")
    h.reply("DONE 4 GET")
    expect(h.client.snapshot().error).toBe("Incomplete actuator settings.")
  })

  it("reacts to a correlated command ERR without waiting for a later fault event", async () => {
    const h = harness()
    h.start(closedLine)
    const move = h.client.execute("OPEN")
    const failed = expect(move).rejects.toThrow("SWITCH")
    h.reply("ERR 3 SWITCH")
    await settled(failed)
    expect(h.client.snapshot()).toEqual({
      connected: true,
      status: null,
      pending: null,
      error: "SWITCH",
      positionLost: true,
    })
    expect(h.sent).toEqual(["1 GET\n", "2 STATUS\n", "3 OPEN\n", "4 STATUS\n"])
    const unknown = harness()
    unknown.client.connected()
    unknown.hello()
    const stop = unknown.client.execute("STOP")
    const rejected = expect(stop).rejects.toThrow("SWITCH")
    unknown.reply("ERR 2 SWITCH")
    await settled(rejected)
    expect(unknown.sent).toEqual(["1 GET\n", "2 STOP\n"])
  })

  it("requires Stop after missing ACK or contradictory post-DONE telemetry", async () => {
    for (const ack of [false, true]) {
      const h = harness()
      h.start(closedLine)
      const move = h.client.execute("OPEN")
      const failed = expect(move).rejects.toThrow(
        ack
          ? "Actuator telemetry did not confirm the command."
          : "The actuator did not acknowledge the move."
      )
      if (ack) h.reply("ACK 3 OPEN")
      h.reply("DONE 3 OPEN")
      if (ack) h.status(closedLine)
      await settled(failed)
      expect(h.client.reason("HOME")).toBe(
        "Stop the actuator before using this control."
      )
    }
  })
})
