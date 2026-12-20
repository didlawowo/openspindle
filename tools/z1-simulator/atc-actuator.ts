// Simulated board protocol: docs/atc-actuator.md (PR #66).
export const ATC_FAULTS = [
  "none",
  "home-missing",
  "home-stuck",
  "lost-steps",
  "open-not-confirmed",
  "reboot-mid-move",
  "overtravel",
  "move-timeout",
  "save-failed",
] as const
export type AtcFault = (typeof ATC_FAULTS)[number]

const parameters = {
  open_steps: [800, 1, 200000],
  speed: [1600, 10, 20000],
  accel: [4000, 10, 200000],
  home_speed: [400, 10, 5000],
  home_max_steps: [1200, 10, 400000],
  home_backoff_max: [100, 1, 100000],
  home_overtravel: [20, 0, 1000],
  switch_clear_steps: [80, 1, 100000],
  move_timeout_ms: [3000, 100, 120000],
  dir_invert: [0, 0, 1],
  ena_on_level: [0, 0, 1],
  home_active_level: [0, 0, 1],
  open_sensor_enabled: [0, 0, 1],
  open_sensor_active_level: [0, 0, 1],
  idle_disable: [1, 0, 1],
  debug: [0, 0, 1],
} as const

type Key = keyof typeof parameters
type Settings = Record<Key, number>
type State =
  "UNHOMED" | "HOMING" | "CLOSED" | "OPENING" | "OPEN" | "CLOSING" | "FAULT"
type Verb = "HOME" | "OPEN" | "CLOSE"
type Move = {
  id: string
  verb: Verb
  start: number
  end: number
  from: number
  to: number
  physicalFrom: number
  physicalTo: number
  fault: string
  reboot: boolean
}

const keys = Object.keys(parameters) as Key[]
const wiring: ReadonlyArray<Key> = [
  "dir_invert",
  "ena_on_level",
  "home_active_level",
  "open_sensor_enabled",
  "open_sensor_active_level",
]
const geometry: ReadonlyArray<Key> = [
  "open_steps",
  "home_overtravel",
  "switch_clear_steps",
]

function defaults(): Settings {
  return Object.fromEntries(
    keys.map((key) => [key, parameters[key][0]])
  ) as Settings
}

function isKey(key: string): key is Key {
  return Object.hasOwn(parameters, key)
}

export function configError(p: Settings): string {
  const clear = p.home_overtravel + p.switch_clear_steps
  if (p.open_steps <= clear)
    return "open_steps<=home_overtravel+switch_clear_steps"
  if (p.home_backoff_max > clear)
    return "home_backoff_max>home_overtravel+switch_clear_steps"
  if (p.home_max_steps > 2 * p.open_steps) return "home_max_steps>2*open_steps"
  return ""
}

/** Symmetric acceleration/deceleration, triangular for short moves. */
export function travelMs(steps: number, speed: number, accel: number): number {
  const ramp = (speed * speed) / accel
  if (steps <= ramp) return 2000 * Math.sqrt(steps / accel)
  return 1000 * (steps / speed + speed / accel)
}

export class FakeAtcActuator {
  private settings = defaults()
  private saved = defaults()
  private state: State = "UNHOMED"
  private pos = 0
  private physical = 0
  private target = 0
  private motor = false
  private fault = "none"
  private move: Move | null = null
  private rebooted = false

  private injection: AtcFault

  constructor(injection: AtcFault = ATC_FAULTS[0]) {
    this.injection = injection
  }

  /** Change a fault between commands when driving the simulator in a test. */
  setFault(injection: AtcFault): void {
    this.injection = injection
  }

  greeting(cause = "poweron"): string {
    return `HELLO atc-z1 fw=sim reset=${cause} state=UNHOMED`
  }

  private home(): boolean {
    if (this.injection === "home-missing") return false
    return (
      this.injection === "home-stuck" ||
      this.physical <= this.settings.home_overtravel
    )
  }

  private openSensor(): boolean {
    return (
      this.settings.open_sensor_enabled === 1 &&
      this.injection !== "open-not-confirmed" &&
      this.physical >= this.settings.open_steps
    )
  }

  private forget(): void {
    this.motor = false
    if (this.state !== "FAULT") this.state = "UNHOMED"
  }

  reset(): string[] {
    this.move = null
    this.settings = { ...this.saved }
    this.state = "UNHOMED"
    this.motor = false
    this.fault = "none"
    this.pos = 0
    this.target = 0
    return [this.greeting("external")]
  }

  disconnect(): void {
    if (this.move) this.interrupt()
  }

  private interrupt(): Move | null {
    const move = this.move
    // When idle, both assignments are already true: completion, failure and
    // reset leave the target equal to the position and no pending move.
    this.move = null
    this.target = this.pos
    this.forget()
    return move
  }

  private stop(id: string): string[] {
    const move = this.interrupt()
    const done = `DONE ${id} STOP was=${move ? "moving" : "idle"} state=${this.state}`
    return move ? [`ERR ${move.id} STOPPED`, done] : [done]
  }

  private fail(id: string, fault: string): string[] {
    this.move = null
    this.motor = false
    this.target = this.pos
    this.state = "FAULT"
    this.fault = fault
    return [`ERR ${id} ${fault} pos=${this.pos}`, `EVT FAULT ${fault}`]
  }

  private start(id: string, verb: Verb, now: number): string[] {
    const p = this.settings
    const clear = p.home_overtravel + p.switch_clear_steps
    const homeSpeed = Math.min(p.home_speed, p.speed)
    let to = 0
    let physicalTo = 0
    let duration = 0
    let fault = ""
    if (verb === "HOME") {
      this.state = "HOMING"
      const backoff = this.home()
        ? Math.min(p.home_backoff_max, p.home_overtravel + 1)
        : 0
      const approach = Math.abs(this.physical + backoff - p.home_overtravel)
      duration =
        (1000 * (backoff + approach)) / homeSpeed +
        travelMs(p.home_overtravel, p.speed, p.accel)
      if (
        this.injection === "home-stuck" ||
        (this.home() && p.home_backoff_max <= p.home_overtravel)
      ) {
        fault = "SWITCH_STUCK"
        duration = (1000 * p.home_backoff_max) / homeSpeed
        to = this.pos + p.home_backoff_max
        physicalTo = this.physical + p.home_backoff_max
      } else if (
        this.injection === "home-missing" ||
        this.physical > p.home_max_steps + p.home_overtravel
      ) {
        fault = "HOME_NOT_FOUND"
        duration = (1000 * p.home_max_steps) / homeSpeed
        to = this.pos - p.home_max_steps
        physicalTo = this.physical - p.home_max_steps
      } else if (this.injection === "overtravel" && p.open_sensor_enabled) {
        fault = "OVERTRAVEL"
        physicalTo = p.open_steps
        to = this.pos + p.open_steps
        duration = (1000 * p.open_steps) / homeSpeed
      }
    } else if (verb === "OPEN") {
      this.state = "OPENING"
      to = p.open_steps
      physicalTo = to
      // OPEN starts only from the homed, CLOSED position (zero).
      duration = travelMs(to, p.speed, p.accel)
      if (this.injection === "home-stuck") {
        fault = "SWITCH_STUCK"
        physicalTo = to = clear + 1
        duration = travelMs(to, p.speed, p.accel)
      } else {
        if (this.injection === "lost-steps")
          physicalTo = Math.max(0, to - clear - 1)
        if (
          p.open_sensor_enabled &&
          (this.injection === "open-not-confirmed" || physicalTo < to)
        ) {
          fault = "OPEN_NOT_CONFIRMED"
          duration += 50
        }
      }
    } else {
      this.state = "CLOSING"
      duration = travelMs(this.pos, p.speed, p.accel)
      // OPEN completes either at its target or with the injected loss of
      // clear + 1 steps. No geometry setting changes while OPEN.
      if (this.pos !== this.physical) {
        fault = "POSITION_LOST"
        to = this.pos - this.physical + p.home_overtravel
        physicalTo = p.home_overtravel
        duration = travelMs(this.pos - to, p.speed, p.accel)
      }
    }
    this.target = verb === "OPEN" ? p.open_steps : 0
    if (this.injection === "move-timeout") {
      fault = "MOVE_TIMEOUT"
      duration = duration + p.move_timeout_ms + 1
      to = this.pos
      physicalTo = this.physical
    }
    const reboot = this.injection === "reboot-mid-move" && !this.rebooted
    if (reboot) {
      duration /= 2
      to = Math.round((this.pos + to) / 2)
      physicalTo = (this.physical + physicalTo) / 2
    }
    this.move = {
      id,
      verb,
      start: now,
      end: now + Math.max(5, duration),
      from: this.pos,
      to,
      physicalFrom: this.physical,
      physicalTo,
      fault,
      reboot,
    }
    this.motor = true
    return [`ACK ${id} ${verb}`]
  }

  tick(now: number): string[] {
    const m = this.move
    if (!m) return []
    const progress = Math.min(
      1,
      Math.max(0, (now - m.start) / (m.end - m.start))
    )
    this.pos = Math.round(m.from + (m.to - m.from) * progress)
    this.physical = m.physicalFrom + (m.physicalTo - m.physicalFrom) * progress
    if (now < m.end) return []
    if (m.reboot) {
      this.rebooted = true
      return this.reset()
    }
    if (m.fault) return this.fail(m.id, m.fault)
    if (m.verb !== "OPEN" && !this.home())
      return this.fail(m.id, "POSITION_LOST")
    this.move = null
    this.state = m.verb === "OPEN" ? "OPEN" : "CLOSED"
    if (this.state === "CLOSED" && this.settings.idle_disable)
      this.motor = false
    return [`DONE ${m.id} ${m.verb} pos=${this.pos}`]
  }

  receive(line: string, now: number): string[] {
    return [...this.tick(now), ...this.command(line, now)]
  }

  private command(line: string, now: number): string[] {
    if (line.length > 96) return ["ERR - LINE_TOO_LONG"]
    // split() always returns at least one token, even for an empty line.
    const [first, ...words] = line.trim().split(/[ \t]+/)
    let verb = first
    let id = "-"
    if (!verb) return []
    if (/^\d/.test(verb)) {
      if (!/^\d{1,9}$/.test(verb)) {
        if (words[0]?.toUpperCase() === "STOP") return this.stop("-")
        return ["ERR - BAD_ARGUMENT id must be 1-9 digits"]
      }
      id = verb
      verb = words.shift() ?? ""
      if (id === "999999999") return [`ERR ${id} BAD_ARGUMENT reserved id`]
      if (!verb) return [`ERR ${id} BAD_ARGUMENT missing command`]
    }
    verb = verb.toUpperCase()
    const done = (detail = "") => [`DONE ${id} ${verb}${detail}`]
    const err = (code: string) => [`ERR ${id} ${code}`]
    const p = this.settings
    const debug = p.debug ? [`# cmd id=${id} verb=${verb}`] : []
    const reply = (): string[] => {
      if (verb === "STOP") return this.stop(id)
      if (verb === "PING") return done(" atc-z1 fw=sim")
      if (verb === "STATUS")
        return done(
          ` state=${this.state} pos=${this.pos} target=${this.target} home=${Number(this.home())} open_sensor=${Number(this.openSensor())} motor=${this.motor ? "on" : "off"} fault=${this.fault}`
        )
      if (this.move) return err(`BUSY ${this.state}`)
      if (verb === "CLEAR") {
        if (this.state === "FAULT") this.state = "UNHOMED"
        this.fault = "none"
        return done(` state=${this.state}`)
      }
      if (verb === "GET") {
        const key = words[0]
        if (key) {
          if (!isKey(key)) return err(`UNKNOWN_PARAM ${key}`)
          return done(` ${key}=${p[key]}`)
        }
        return [
          ...keys.map((k) => {
            const [def, min, max] = parameters[k]
            return `PARAM ${k}=${p[k]} default=${def} min=${min} max=${max}`
          }),
          ...done(),
        ]
      }
      if (verb === "SET") {
        const [key, raw] = words
        if (!key || !raw) return err("BAD_ARGUMENT usage: SET <key> <value>")
        if (!isKey(key)) return err(`UNKNOWN_PARAM ${key}`)
        const [, min, max] = parameters[key]
        const value = Number(raw)
        if (!/^[+-]?\d+$/.test(raw) || value < min || value > max)
          return err(`OUT_OF_RANGE ${key} range=${min}..${max}`)
        if (
          this.state === "OPEN" &&
          (wiring.includes(key) || geometry.includes(key))
        )
          return err("NOT_CLOSED CLOSE first")
        p[key] = value
        if (wiring.includes(key)) this.forget()
        return done(` ${key}=${value}`)
      }
      if (verb === "SAVE") {
        if (this.injection === "save-failed") return err("SAVE_FAILED")
        this.saved = { ...p }
        return done()
      }
      if (verb === "DEFAULTS") {
        if (this.state === "OPEN") return err("NOT_CLOSED CLOSE first")
        for (const key of keys) {
          if (!wiring.includes(key)) p[key] = parameters[key][0]
        }
        this.forget()
        return done(" wiring kept, not saved")
      }
      if (verb === "HOME" || verb === "OPEN" || verb === "CLOSE") {
        if (this.state === "FAULT") return err(`FAULTED ${this.fault}`)
        if (verb === "HOME" && this.state === "OPEN")
          return err("NOT_CLOSED CLOSE first")
        if (
          (verb === "OPEN" && this.state === "OPEN") ||
          (verb === "CLOSE" && this.state === "CLOSED")
        )
          return [`ACK ${id} ${verb}`, ...done(` pos=${this.pos} already`)]
        if (
          (verb === "OPEN" && this.state !== "CLOSED") ||
          (verb === "CLOSE" && this.state !== "OPEN")
        )
          return err(`NOT_HOMED ${this.state}`)
        if (verb !== "CLOSE") {
          const bad = configError(p)
          if (bad) return err(`BAD_CONFIG ${bad}`)
        }
        if (verb === "HOME" && this.openSensor())
          return err("OPEN_SENSOR_ACTIVE")
        if (verb === "OPEN" && !this.home())
          return this.fail(id, "POSITION_LOST")
        return this.start(id, verb, now)
      }
      return err(`UNKNOWN_COMMAND ${verb}`)
    }
    return [...debug, ...reply()]
  }
}
