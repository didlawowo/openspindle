import { describe, expect, it } from "vitest"
import { FakeAtcActuator, travelMs } from "./atc-actuator.ts"
import type { AtcFault } from "./atc-actuator.ts"

const closed =
  "state=CLOSED pos=0 target=0 home=1 open_sensor=0 motor=off fault=none"
const unhomed =
  "state=UNHOMED pos=0 target=0 home=1 open_sensor=0 motor=off fault=none"
const opened =
  "state=OPEN pos=800 target=800 home=0 open_sensor=0 motor=on fault=none"

function homed(fault: AtcFault = "none") {
  const board = new FakeAtcActuator(fault)
  expect(board.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
  expect(board.tick(196)).toEqual([])
  expect(board.tick(197)).toEqual(["DONE 1 HOME pos=0"])
  return board
}

describe("fake ATC actuator", () => {
  it("uses the triangular and trapezoidal travel times", () => {
    expect(travelMs(25, 1000, 10000)).toBe(100)
    expect(travelMs(100, 1000, 10000)).toBe(200)
    expect(travelMs(800, 1600, 4000)).toBe(900)
    expect(travelMs(0, 1000, 10000)).toBe(0)
    expect(travelMs(9, 21, 49)).toBe(857.1428571428572)
  })

  it("boots unhomed, parses ids and reports exact replies", () => {
    const b = new FakeAtcActuator()
    expect(b.greeting()).toBe("HELLO atc-z1 fw=sim reset=poweron state=UNHOMED")
    expect(b.receive("STATUS", 0)).toEqual([`DONE - STATUS ${unhomed}`])
    expect(b.receive("00012\tping", 0)).toEqual([
      "DONE 00012 PING atc-z1 fw=sim",
    ])
    expect(b.receive("  ", 0)).toEqual([])
    expect(b.receive("7", 0)).toEqual(["ERR 7 BAD_ARGUMENT missing command"])
    expect(b.receive("1234567890 PING", 0)).toEqual([
      "ERR - BAD_ARGUMENT id must be 1-9 digits",
    ])
    expect(b.receive("1x PING", 0)).toEqual([
      "ERR - BAD_ARGUMENT id must be 1-9 digits",
    ])
    expect(b.receive("999999999 PING", 0)).toEqual([
      "ERR 999999999 BAD_ARGUMENT reserved id",
    ])
    expect(b.receive("987654321 PING", 0)).toEqual([
      "DONE 987654321 PING atc-z1 fw=sim",
    ])
    expect(b.receive("ping".padEnd(96), 0)).toEqual([
      "DONE - PING atc-z1 fw=sim",
    ])
    expect(b.receive("ping".padEnd(97), 0)).toEqual(["ERR - LINE_TOO_LONG"])
    expect(b.receive("5 bogus", 0)).toEqual(["ERR 5 UNKNOWN_COMMAND BOGUS"])
    expect(b.receive("6 OPEN", 0)).toEqual(["ERR 6 NOT_HOMED UNHOMED"])
    expect(b.receive("7 CLOSE", 0)).toEqual(["ERR 7 NOT_HOMED UNHOMED"])
    expect(b.receive("8 CLEAR", 0)).toEqual(["DONE 8 CLEAR state=UNHOMED"])
  })

  it("moves asynchronously and refuses other commands", () => {
    const b = new FakeAtcActuator()
    expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
    expect(b.receive("2 STATUS", 1)).toEqual([
      "DONE 2 STATUS state=HOMING pos=0 target=0 home=1 open_sensor=0 motor=on fault=none",
    ])
    expect(b.receive("3 PING", 1)).toEqual(["DONE 3 PING atc-z1 fw=sim"])
    for (const verb of [
      "HOME",
      "OPEN",
      "CLOSE",
      "CLEAR",
      "GET",
      "SET speed 12",
      "SAVE",
      "DEFAULTS",
      "BOGUS",
    ]) {
      expect(b.receive(`4 ${verb}`, 1)).toEqual(["ERR 4 BUSY HOMING"])
    }
    expect(b.receive("5 STATUS", 197)).toEqual([
      "DONE 1 HOME pos=0",
      `DONE 5 STATUS ${closed}`,
    ])
    expect(b.receive("6 CLOSE", 197)).toEqual([
      "ACK 6 CLOSE",
      "DONE 6 CLOSE pos=0 already",
    ])
    expect(b.receive("7 OPEN", 1000)).toEqual(["ACK 7 OPEN"])
    expect(b.receive("8 STATUS", 1450)).toEqual([
      "DONE 8 STATUS state=OPENING pos=400 target=800 home=0 open_sensor=0 motor=on fault=none",
    ])
    expect(b.tick(1899)).toEqual([])
    expect(b.tick(1900)).toEqual(["DONE 7 OPEN pos=800"])
    expect(b.receive("9 STATUS", 1900)).toEqual([`DONE 9 STATUS ${opened}`])
    expect(b.receive("10 OPEN", 1900)).toEqual([
      "ACK 10 OPEN",
      "DONE 10 OPEN pos=800 already",
    ])
    for (const verb of [
      "HOME",
      "DEFAULTS",
      "SET dir_invert 1",
      "SET open_steps 999",
      "SET home_overtravel 30",
      "SET switch_clear_steps 90",
    ]) {
      expect(b.receive(`11 ${verb}`, 1900)).toEqual([
        "ERR 11 NOT_CLOSED CLOSE first",
      ])
    }
    expect(b.receive("12 CLEAR", 1900)).toEqual(["DONE 12 CLEAR state=OPEN"])
    expect(b.receive("13 CLOSE", 2000)).toEqual(["ACK 13 CLOSE"])
    expect(b.receive("14 STATUS", 2450)).toEqual([
      "DONE 14 STATUS state=CLOSING pos=400 target=0 home=0 open_sensor=0 motor=on fault=none",
    ])
    expect(b.tick(2899)).toEqual([])
    expect(b.tick(2900)).toEqual(["DONE 13 CLOSE pos=0"])
    expect(b.tick(3000)).toEqual([])
    expect(b.receive("15 STATUS", 3000)).toEqual([`DONE 15 STATUS ${closed}`])
  })

  it("stops a pending move exactly once, including malformed STOP ids", () => {
    const b = homed()
    expect(b.receive("3 OPEN", 1000)).toEqual(["ACK 3 OPEN"])
    expect(b.receive("1234567890 stop", 1450)).toEqual([
      "ERR 3 STOPPED",
      "DONE - STOP was=moving state=UNHOMED",
    ])
    expect(b.receive("4 STATUS", 1450)).toEqual([
      "DONE 4 STATUS state=UNHOMED pos=400 target=400 home=0 open_sensor=0 motor=off fault=none",
    ])
    expect(b.tick(2000)).toEqual([])
    expect(b.receive("5 STOP", 2000)).toEqual([
      "DONE 5 STOP was=idle state=UNHOMED",
    ])
    expect(b.receive("6 HOME", 2000)).toEqual(["ACK 6 HOME"])
    expect(b.tick(4000)).toEqual(["DONE 6 HOME pos=0"])
    expect(b.receive("7 OPEN", 4000)).toEqual(["ACK 7 OPEN"])
    b.disconnect()
    expect(b.tick(5000)).toEqual([])
    expect(b.receive("8 STATUS", 5000)).toEqual([`DONE 8 STATUS ${unhomed}`])
  })

  it("validates settings and preserves saved values", () => {
    const b = homed()
    expect(b.receive("1 GET", 200)).toEqual([
      "PARAM open_steps=800 default=800 min=1 max=200000",
      "PARAM speed=1600 default=1600 min=10 max=20000",
      "PARAM accel=4000 default=4000 min=10 max=200000",
      "PARAM home_speed=400 default=400 min=10 max=5000",
      "PARAM home_max_steps=1200 default=1200 min=10 max=400000",
      "PARAM home_backoff_max=100 default=100 min=1 max=100000",
      "PARAM home_overtravel=20 default=20 min=0 max=1000",
      "PARAM switch_clear_steps=80 default=80 min=1 max=100000",
      "PARAM move_timeout_ms=3000 default=3000 min=100 max=120000",
      "PARAM dir_invert=0 default=0 min=0 max=1",
      "PARAM ena_on_level=0 default=0 min=0 max=1",
      "PARAM home_active_level=0 default=0 min=0 max=1",
      "PARAM open_sensor_enabled=0 default=0 min=0 max=1",
      "PARAM open_sensor_active_level=0 default=0 min=0 max=1",
      "PARAM idle_disable=1 default=1 min=0 max=1",
      "PARAM debug=0 default=0 min=0 max=1",
      "DONE 1 GET",
    ])
    expect(b.receive("2 GET speed", 200)).toEqual(["DONE 2 GET speed=1600"])
    expect(b.receive("3 GET constructor", 200)).toEqual([
      "ERR 3 UNKNOWN_PARAM constructor",
    ])
    expect(b.receive("4 SET", 200)).toEqual([
      "ERR 4 BAD_ARGUMENT usage: SET <key> <value>",
    ])
    expect(b.receive("5 SET speed", 200)).toEqual([
      "ERR 5 BAD_ARGUMENT usage: SET <key> <value>",
    ])
    expect(b.receive("6 SET invalid 1", 200)).toEqual([
      "ERR 6 UNKNOWN_PARAM invalid",
    ])
    for (const value of ["9", "20001", "10.5", "1e2", "abc"]) {
      expect(b.receive(`7 SET speed ${value}`, 200)).toEqual([
        "ERR 7 OUT_OF_RANGE speed range=10..20000",
      ])
    }
    for (const value of [10, 20000, 800]) {
      expect(b.receive(`8 SET speed ${value}`, 200)).toEqual([
        `DONE 8 SET speed=${value}`,
      ])
    }
    expect(b.receive("9 STATUS", 200)).toEqual([`DONE 9 STATUS ${closed}`])
    for (const key of [
      "dir_invert",
      "ena_on_level",
      "home_active_level",
      "open_sensor_enabled",
      "open_sensor_active_level",
    ]) {
      expect(b.receive(`10 SET ${key} 1`, 200)).toEqual([
        `DONE 10 SET ${key}=1`,
      ])
    }
    expect(b.receive("11 STATUS", 200)).toEqual([`DONE 11 STATUS ${unhomed}`])
    expect(b.receive("12 SAVE", 200)).toEqual(["DONE 12 SAVE"])
    expect(b.receive("13 SET speed 1000", 200)).toEqual([
      "DONE 13 SET speed=1000",
    ])
    expect(b.receive("14 DEFAULTS", 200)).toEqual([
      "DONE 14 DEFAULTS wiring kept, not saved",
    ])
    expect(b.receive("15 GET speed", 200)).toEqual(["DONE 15 GET speed=1600"])
    for (const key of [
      "dir_invert",
      "ena_on_level",
      "home_active_level",
      "open_sensor_enabled",
      "open_sensor_active_level",
    ]) {
      expect(b.receive(`16 GET ${key}`, 200)).toEqual([`DONE 16 GET ${key}=1`])
    }
    expect(b.reset()).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
    ])
    expect(b.receive("17 GET speed", 200)).toEqual(["DONE 17 GET speed=800"])
    expect(b.receive("18 SET debug 1", 200)).toEqual(["DONE 18 SET debug=1"])
    expect(b.receive("19 PING", 200)).toEqual([
      "# cmd id=19 verb=PING",
      "DONE 19 PING atc-z1 fw=sim",
    ])
    expect(b.receive("20 SET debug 0", 200)).toEqual([
      "# cmd id=20 verb=SET",
      "DONE 20 SET debug=0",
    ])
    expect(b.receive("21 PING", 200)).toEqual(["DONE 21 PING atc-z1 fw=sim"])
  })

  it.each([
    ["open_steps 100", "open_steps<=home_overtravel+switch_clear_steps"],
    [
      "home_backoff_max 101",
      "home_backoff_max>home_overtravel+switch_clear_steps",
    ],
    ["home_max_steps 1601", "home_max_steps>2*open_steps"],
  ])("rejects inconsistent travel: %s", (setting, reason) => {
    const b = homed()
    b.receive(`SET ${setting}`, 200)
    expect(b.receive("2 HOME", 200)).toEqual([`ERR 2 BAD_CONFIG ${reason}`])
    expect(b.receive("3 OPEN", 200)).toEqual([`ERR 3 BAD_CONFIG ${reason}`])
    expect(b.tick(5000)).toEqual([])
  })

  it("uses speed, acceleration, sensor and idle motor settings", () => {
    const b = new FakeAtcActuator()
    b.receive("SET open_sensor_enabled 1", 0)
    b.receive("SET idle_disable 0", 0)
    b.receive("SET speed 800", 0)
    b.receive("SET accel 8000", 0)
    b.receive("1 HOME", 0)
    expect(b.tick(1000)).toEqual(["DONE 1 HOME pos=0"])
    expect(b.receive("2 STATUS", 1000)).toEqual([
      "DONE 2 STATUS state=CLOSED pos=0 target=0 home=1 open_sensor=0 motor=on fault=none",
    ])
    expect(b.receive("3 OPEN", 1000)).toEqual(["ACK 3 OPEN"])
    expect(b.tick(2099)).toEqual([])
    expect(b.tick(2100)).toEqual(["DONE 3 OPEN pos=800"])
    expect(b.receive("4 STATUS", 2100)).toEqual([
      "DONE 4 STATUS state=OPEN pos=800 target=800 home=0 open_sensor=1 motor=on fault=none",
    ])
    b.disconnect()
    expect(b.receive("5 STATUS", 2100)).toEqual([
      "DONE 5 STATUS state=OPEN pos=800 target=800 home=0 open_sensor=1 motor=on fault=none",
    ])
    expect(b.receive("6 STOP", 2100)).toEqual([
      "DONE 6 STOP was=idle state=UNHOMED",
    ])
    expect(b.receive("7 HOME", 2100)).toEqual(["ERR 7 OPEN_SENSOR_ACTIVE"])
  })

  it.each([
    ["home-missing", 3000, -1200, "HOME_NOT_FOUND"],
    ["home-stuck", 250, 100, "SWITCH_STUCK"],
  ] as const)(
    "injects %s and keeps faults latched",
    (injection, duration, pos, code) => {
      const b = new FakeAtcActuator(injection)
      expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
      expect(b.tick(duration - 1)).toEqual([])
      expect(b.tick(duration)).toEqual([
        `ERR 1 ${code} pos=${pos}`,
        `EVT FAULT ${code}`,
      ])
      expect(b.tick(duration + 1)).toEqual([])
      expect(b.receive("2 HOME", duration)).toEqual([`ERR 2 FAULTED ${code}`])
      expect(b.receive("3 OPEN", duration)).toEqual([`ERR 3 FAULTED ${code}`])
      expect(b.receive("4 CLOSE", duration)).toEqual([`ERR 4 FAULTED ${code}`])
      expect(b.receive("5 STOP", duration)).toEqual([
        "DONE 5 STOP was=idle state=FAULT",
      ])
      expect(b.receive("6 CLEAR", duration)).toEqual([
        "DONE 6 CLEAR state=UNHOMED",
      ])
    }
  )

  it("detects a home switch that disappears before OPEN without ACK", () => {
    const b = homed()
    b.setFault("home-missing")
    expect(b.receive("2 OPEN", 1000)).toEqual([
      "ERR 2 POSITION_LOST pos=0",
      "EVT FAULT POSITION_LOST",
    ])
    expect(b.receive("3 SET dir_invert 1", 1000)).toEqual([
      "DONE 3 SET dir_invert=1",
    ])
    expect(b.receive("4 STATUS", 1000)).toEqual([
      "DONE 4 STATUS state=FAULT pos=0 target=0 home=0 open_sensor=0 motor=off fault=POSITION_LOST",
    ])
  })

  it("detects lost steps on closing without a confirmation sensor", () => {
    const b = homed("lost-steps")
    expect(b.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
    expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
    expect(b.receive("3 CLOSE", 2000)).toEqual(["ACK 3 CLOSE"])
    expect(b.tick(2824)).toEqual([])
    expect(b.tick(2825)).toEqual([
      "ERR 3 POSITION_LOST pos=121",
      "EVT FAULT POSITION_LOST",
    ])
  })

  it.each(["lost-steps", "open-not-confirmed"] as const)(
    "reports %s after the 50 ms open-sensor deadline",
    (fault) => {
      const b = new FakeAtcActuator(fault)
      b.receive("SET open_sensor_enabled 1", 0)
      b.receive("1 HOME", 0)
      expect(b.tick(197)).toEqual(["DONE 1 HOME pos=0"])
      expect(b.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
      expect(b.tick(1949)).toEqual([])
      expect(b.tick(1950)).toEqual([
        "ERR 2 OPEN_NOT_CONFIRMED pos=800",
        "EVT FAULT OPEN_NOT_CONFIRMED",
      ])
      expect(b.receive("3 STATUS", 1950)).toEqual([
        "DONE 3 STATUS state=FAULT pos=800 target=800 home=0 open_sensor=0 motor=off fault=OPEN_NOT_CONFIRMED",
      ])
    }
  )

  it("reports overtravel, timeout, save failure and a one-shot reboot", () => {
    const overtravel = new FakeAtcActuator("overtravel")
    overtravel.receive("SET open_sensor_enabled 1", 0)
    overtravel.receive("1 HOME", 0)
    expect(overtravel.tick(1999)).toEqual([])
    expect(overtravel.tick(2000)).toEqual([
      "ERR 1 OVERTRAVEL pos=800",
      "EVT FAULT OVERTRAVEL",
    ])
    const timeout = new FakeAtcActuator("move-timeout")
    timeout.receive("1 HOME", 0)
    expect(timeout.tick(3197)).toEqual([])
    expect(timeout.tick(3198)).toEqual([
      "ERR 1 MOVE_TIMEOUT pos=0",
      "EVT FAULT MOVE_TIMEOUT",
    ])
    expect(new FakeAtcActuator("save-failed").receive("1 SAVE", 0)).toEqual([
      "ERR 1 SAVE_FAILED",
    ])
    const reboot = new FakeAtcActuator("reboot-mid-move")
    reboot.receive("SET speed 1000", 0)
    reboot.receive("SAVE", 0)
    reboot.receive("SET speed 2000", 0)
    expect(reboot.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
    expect(reboot.tick(1000)).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
    ])
    expect(reboot.tick(2000)).toEqual([])
    expect(reboot.receive("2 GET speed", 2000)).toEqual([
      "DONE 2 GET speed=1000",
    ])
    expect(reboot.receive("3 HOME", 2000)).toEqual(["ACK 3 HOME"])
    expect(reboot.tick(3000)).toEqual(["DONE 3 HOME pos=0"])
  })
})

describe("actuator edge cases", () => {
  it("uses the slower configured homing speed and detects physical travel limits", () => {
    const b = new FakeAtcActuator()
    expect(b.receive("SET speed +100", 0)).toEqual(["DONE - SET speed=100"])
    expect(b.receive("SET home_speed 200", 0)).toEqual([
      "DONE - SET home_speed=200",
    ])
    expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
    expect(b.tick(444)).toEqual([])
    expect(b.tick(445)).toEqual(["DONE 1 HOME pos=0"])

    const far = homed()
    far.receive("SET home_max_steps 10", 200)
    far.receive("2 OPEN", 1000)
    expect(far.receive("3 STOP", 1450)).toEqual([
      "ERR 2 STOPPED",
      "DONE 3 STOP was=moving state=UNHOMED",
    ])
    expect(far.receive("4 HOME", 2000)).toEqual(["ACK 4 HOME"])
    expect(far.tick(2024)).toEqual([])
    expect(far.tick(2025)).toEqual([
      "ERR 4 HOME_NOT_FOUND pos=390",
      "EVT FAULT HOME_NOT_FOUND",
    ])
    expect(far.receive("5 STATUS", 2025)).toEqual([
      "DONE 5 STATUS state=FAULT pos=390 target=390 home=0 open_sensor=0 motor=off fault=HOME_NOT_FOUND",
    ])
    expect(far.receive("6 CLEAR", 2025)).toEqual(["DONE 6 CLEAR state=UNHOMED"])
    expect(far.receive("7 STATUS", 2025)).toEqual([
      "DONE 7 STATUS state=UNHOMED pos=390 target=390 home=0 open_sensor=0 motor=off fault=none",
    ])
    far.receive("SET home_max_steps 1200", 2025)
    expect(far.receive("8 HOME", 3000)).toEqual(["ACK 8 HOME"])
    expect(far.tick(4066)).toEqual([])
    expect(far.tick(4067)).toEqual(["DONE 8 HOME pos=0"])
  })

  it("detects the switch at the backoff limit and during opening", () => {
    const b = new FakeAtcActuator()
    b.receive("SET home_backoff_max 20", 0)
    expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
    expect(b.tick(49)).toEqual([])
    expect(b.tick(50)).toEqual([
      "ERR 1 SWITCH_STUCK pos=20",
      "EVT FAULT SWITCH_STUCK",
    ])
    expect(b.receive("2 STATUS", 50)).toEqual([
      "DONE 2 STATUS state=FAULT pos=20 target=20 home=1 open_sensor=0 motor=off fault=SWITCH_STUCK",
    ])

    const stuck = homed()
    stuck.setFault("home-stuck")
    expect(stuck.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
    expect(stuck.tick(1317)).toEqual([])
    expect(stuck.tick(1318)).toEqual([
      "ERR 2 SWITCH_STUCK pos=101",
      "EVT FAULT SWITCH_STUCK",
    ])
    expect(stuck.receive("3 STATUS", 1318)).toEqual([
      "DONE 3 STATUS state=FAULT pos=101 target=101 home=1 open_sensor=0 motor=off fault=SWITCH_STUCK",
    ])
    stuck.setFault("none")
    expect(stuck.receive("4 STATUS", 1318)).toEqual([
      "DONE 4 STATUS state=FAULT pos=101 target=101 home=0 open_sensor=0 motor=off fault=SWITCH_STUCK",
    ])
  })

  it("checks the home sensor when closing completes, even after a fault change", () => {
    const b = homed()
    b.receive("2 OPEN", 1000)
    expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
    expect(b.receive("3 SET speed 800", 1900)).toEqual(["DONE 3 SET speed=800"])
    expect(b.receive("4 CLOSE", 2000)).toEqual(["ACK 4 CLOSE"])
    b.setFault("home-missing")
    expect(b.tick(3199)).toEqual([])
    expect(b.tick(3200)).toEqual([
      "ERR 4 POSITION_LOST pos=0",
      "EVT FAULT POSITION_LOST",
    ])
  })

  it("resets a move and does not restore an unsaved value or the logical position", () => {
    const b = homed()
    b.receive("SET open_sensor_enabled 1", 200)
    b.receive("SAVE", 200)
    b.receive("SET speed 800", 200)
    b.receive("1 HOME", 200)
    expect(b.tick(1000)).toEqual(["DONE 1 HOME pos=0"])
    b.receive("2 OPEN", 1000)
    expect(b.tick(1600)).toEqual([])
    expect(b.reset()).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
    ])
    expect(b.tick(3000)).toEqual([])
    expect(b.receive("3 STATUS", 3000)).toEqual([
      "DONE 3 STATUS state=UNHOMED pos=0 target=0 home=0 open_sensor=0 motor=off fault=none",
    ])
    expect(b.receive("4 GET speed", 3000)).toEqual(["DONE 4 GET speed=1600"])
  })

  it("reboots once midway through a nonzero move", () => {
    const b = homed()
    b.setFault("reboot-mid-move")
    expect(b.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
    expect(b.receive("3 STATUS", 1225)).toEqual([
      "DONE 3 STATUS state=OPENING pos=200 target=800 home=0 open_sensor=0 motor=on fault=none",
    ])
    expect(b.tick(1449)).toEqual([])
    expect(b.tick(1450)).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
    ])
    expect(b.receive("4 STATUS", 1450)).toEqual([
      "DONE 4 STATUS state=UNHOMED pos=0 target=0 home=0 open_sensor=0 motor=off fault=none",
    ])
    expect(b.receive("5 HOME", 1450)).toEqual(["ACK 5 HOME"])
    expect(b.tick(2541)).toEqual([])
    expect(b.tick(2542)).toEqual(["DONE 5 HOME pos=0"])
  })

  it("keeps the minimum duration and clamps progress to the travel endpoints", () => {
    const b = new FakeAtcActuator()
    b.receive("SET home_overtravel 0", 0)
    b.receive("SET home_backoff_max 1", 0)
    b.receive("SET home_speed 5000", 0)
    b.receive("SET speed 20000", 0)
    expect(b.receive("1 HOME", 100)).toEqual(["ACK 1 HOME"])
    expect(b.tick(99)).toEqual([])
    expect(b.tick(104)).toEqual([])
    expect(b.tick(105)).toEqual(["DONE 1 HOME pos=0"])
    b.receive("2 OPEN", 1000)
    expect(b.receive("3 STATUS", 999)).toEqual([
      "DONE 3 STATUS state=OPENING pos=0 target=800 home=1 open_sensor=0 motor=on fault=none",
    ])
    expect(b.tick(5000)).toEqual(["DONE 2 OPEN pos=800"])
    expect(b.receive("4 STATUS", 5001)).toEqual([`DONE 4 STATUS ${opened}`])
  })
})

it("accepts the exact travel configuration boundary and clamps lost physical steps", () => {
  const b = new FakeAtcActuator("lost-steps")
  b.receive("SET open_steps 101", 0)
  b.receive("SET home_max_steps 202", 0)
  expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
  expect(b.tick(197)).toEqual(["DONE 1 HOME pos=0"])
  expect(b.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
  expect(b.tick(1318)).toEqual(["DONE 2 OPEN pos=101"])
  expect(b.receive("3 STATUS", 1318)).toEqual([
    "DONE 3 STATUS state=OPEN pos=101 target=101 home=1 open_sensor=0 motor=on fault=none",
  ])
})

it.each(["open-not-confirmed", "overtravel"] as const)(
  "does not report %s without the optional open sensor",
  (fault) => {
    const b = homed(fault)
    expect(b.receive("2 OPEN", 1000)).toEqual(["ACK 2 OPEN"])
    expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
    expect(b.receive("3 STATUS", 1900)).toEqual([`DONE 3 STATUS ${opened}`])
  }
)

it("keeps the previous physical and logical positions on a timed-out move", () => {
  const b = homed()
  b.receive("2 OPEN", 1000)
  expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
  b.setFault("move-timeout")
  expect(b.receive("3 CLOSE", 2000)).toEqual(["ACK 3 CLOSE"])
  expect(b.receive("4 STATUS", 4000)).toEqual([
    "DONE 4 STATUS state=CLOSING pos=800 target=0 home=0 open_sensor=0 motor=on fault=none",
  ])
  expect(b.tick(5900)).toEqual([])
  expect(b.tick(5901)).toEqual([
    "ERR 3 MOVE_TIMEOUT pos=800",
    "EVT FAULT MOVE_TIMEOUT",
  ])
  expect(b.receive("5 STATUS", 5901)).toEqual([
    "DONE 5 STATUS state=FAULT pos=800 target=800 home=0 open_sensor=0 motor=off fault=MOVE_TIMEOUT",
  ])
  expect(b.reset()).toEqual([
    "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
  ])
  expect(b.receive("6 STATUS", 6000)).toEqual([
    "DONE 6 STATUS state=UNHOMED pos=0 target=0 home=0 open_sensor=0 motor=off fault=none",
  ])
})

it("parses multiple delimiters, prefixed names and invalid ids without commands", () => {
  const b = new FakeAtcActuator()
  expect(b.receive("  12  \t PING  ", 0)).toEqual([
    "DONE 12 PING atc-z1 fw=sim",
  ])
  expect(b.receive("BAD1", 0)).toEqual(["ERR - UNKNOWN_COMMAND BAD1"])
  expect(b.receive("1234567890", 0)).toEqual([
    "ERR - BAD_ARGUMENT id must be 1-9 digits",
  ])
  expect(b.receive("SET home_overtravel -0", 0)).toEqual([
    "DONE - SET home_overtravel=0",
  ])
})

it("accepts a home search from exactly the configured limit", () => {
  const b = homed()
  b.receive("SET home_max_steps 10", 200)
  b.receive("2 OPEN", 1000)
  expect(b.receive("3 STOP", 1033.75)).toEqual([
    "ERR 2 STOPPED",
    "DONE 3 STOP was=moving state=UNHOMED",
  ])
  expect(b.receive("4 STATUS", 1033.75)).toEqual([
    "DONE 4 STATUS state=UNHOMED pos=30 target=30 home=0 open_sensor=0 motor=off fault=none",
  ])
  expect(b.receive("5 HOME", 2000)).toEqual(["ACK 5 HOME"])
  expect(b.tick(2166)).toEqual([])
  expect(b.tick(2167)).toEqual(["DONE 5 HOME pos=0"])
})

it("allows closing despite newly invalid homing bounds", () => {
  const b = homed()
  b.receive("2 OPEN", 1000)
  expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
  expect(b.receive("3 SET home_max_steps 1601", 1900)).toEqual([
    "DONE 3 SET home_max_steps=1601",
  ])
  expect(b.receive("4 CLOSE", 2000)).toEqual(["ACK 4 CLOSE"])
  expect(b.tick(2900)).toEqual(["DONE 4 CLOSE pos=0"])
  expect(b.receive("5 HOME", 3000)).toEqual([
    "ERR 5 BAD_CONFIG home_max_steps>2*open_steps",
  ])
})

it("tracks physical backoff even after the injected stuck switch is released", () => {
  const b = new FakeAtcActuator("home-stuck")
  expect(b.receive("1 HOME", 0)).toEqual(["ACK 1 HOME"])
  expect(b.tick(250)).toEqual([
    "ERR 1 SWITCH_STUCK pos=100",
    "EVT FAULT SWITCH_STUCK",
  ])
  b.setFault("none")
  expect(b.receive("2 STATUS", 250)).toEqual([
    "DONE 2 STATUS state=FAULT pos=100 target=100 home=0 open_sensor=0 motor=off fault=SWITCH_STUCK",
  ])
})

it("closes with the open confirmation sensor active", () => {
  const b = new FakeAtcActuator()
  b.receive("SET open_sensor_enabled 1", 0)
  b.receive("1 HOME", 0)
  expect(b.tick(197)).toEqual(["DONE 1 HOME pos=0"])
  b.receive("2 OPEN", 1000)
  expect(b.tick(1900)).toEqual(["DONE 2 OPEN pos=800"])
  expect(b.receive("3 STATUS", 1900)).toEqual([
    "DONE 3 STATUS state=OPEN pos=800 target=800 home=0 open_sensor=1 motor=on fault=none",
  ])
  expect(b.receive("4 CLOSE", 2000)).toEqual(["ACK 4 CLOSE"])
  expect(b.tick(2900)).toEqual(["DONE 4 CLOSE pos=0"])
})
