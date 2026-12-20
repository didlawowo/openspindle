import type { Clock, TimerHandle } from "../../core/ports.ts"
import {
  actionReason,
  actionTimeout,
  parseParameter,
  parseStatus,
  readSettings,
  verifiesAction,
} from "./atc-protocol.ts"
import type { AtcAction, AtcSettings, AtcStatus } from "./atc-protocol.ts"

const HELLO_WAIT_MS = 1500
const QUERY_TIMEOUT_MS = 2000
const POLL_MS = 400

export type AtcLinkState = {
  connected: boolean
  status: AtcStatus | null
  pending: AtcAction | null
  error: string | null
  positionLost: boolean
}

type Query = {
  id: string
  verb: "PING" | "GET" | "STATUS"
  sentAt: number
}

type Pending = {
  id: string
  action: AtcAction
  acknowledged: boolean
  done: boolean
  expiresAt: number
  resolve: () => void
  reject: (error: Error) => void
}

/**
 * One already-open, exclusive transport for the entire session. Only execute sends an
 * actuator control. The timer sends read-only queries; neither it nor receive retries moves.
 */
export class AtcClient {
  private readonly clock: Clock
  private readonly write: (line: string) => void
  private readonly changed: (state: AtcLinkState) => void
  private timer: TimerHandle | null = null
  private nextId = 1
  private line = ""
  private dropping = false
  private live = false
  private identified = false
  private helloUntil = 0
  private query: Query | null = null
  private pending: Pending | null = null
  private parameters = new Map<string, number>()
  private settings: AtcSettings | null = null
  private initialStatus = false
  private uncertain = false
  private current: AtcLinkState = {
    connected: false,
    status: null,
    pending: null,
    error: null,
    positionLost: true,
  }

  constructor(
    clock: Clock,
    write: (line: string) => void,
    changed: (state: AtcLinkState) => void
  ) {
    this.clock = clock
    this.write = write
    this.changed = changed
  }

  snapshot(): AtcLinkState {
    return this.current
  }

  private patch(patch: Partial<AtcLinkState>) {
    this.current = { ...this.current, ...patch }
    this.changed(this.current)
  }

  /** Called once by the transport after the port opens. */
  connected() {
    this.live = true
    this.helloUntil = this.clock.now() + HELLO_WAIT_MS
    this.schedule()
  }

  disconnected(error: string) {
    this.live = false
    this.identified = false
    this.query = null
    this.clock.clearTimeout(this.timer)
    this.timer = null
    this.fail(error)
    this.patch({ connected: false, status: null, positionLost: true })
  }

  private id() {
    if (this.nextId >= 999999999)
      throw new Error("Actuator command identifiers exhausted.")
    return String(this.nextId++)
  }

  private send(id: string, verb: string) {
    try {
      this.write(`${id} ${verb}\n`)
    } catch {
      this.disconnected("Could not write to the actuator.")
    }
  }

  private ask(verb: Query["verb"], sentAt = this.clock.now()) {
    const id = this.id()
    this.query = { id, verb, sentAt }
    this.send(id, verb)
  }

  private schedule() {
    if (!this.live) return
    this.timer = this.clock.setTimeout(() => this.tick(), POLL_MS)
  }

  private tick() {
    if (!this.live) return
    const now = this.clock.now()
    if (this.pending && now >= this.pending.expiresAt) {
      this.uncertain = true
      this.fail("The actuator did not confirm the command.")
    }
    if (this.query && now - this.query.sentAt >= QUERY_TIMEOUT_MS) {
      this.disconnected("The actuator did not answer.")
      return
    }
    if (!this.identified && !this.query && now >= this.helloUntil)
      this.ask("PING")
    else if (this.identified && this.settings && !this.query) this.ask("STATUS")
    // A pending STATUS reply must not suppress the heartbeat during a move.
    else if (this.pending && this.query?.verb === "STATUS")
      this.ask("STATUS", this.query.sentAt)
    this.schedule()
  }

  private identify(reboot: boolean) {
    this.identified = true
    this.query = null
    this.parameters.clear()
    this.settings = null
    this.initialStatus = !reboot
    this.uncertain = false
    if (reboot) this.fail("The actuator rebooted; its position is lost.")
    this.patch({
      connected: true,
      status: null,
      positionLost: true,
    })
    this.ask("GET")
  }

  reason(action: AtcAction): string | null {
    if (!this.live) return "Connect the actuator first."
    if (action === "STOP") return null
    if (this.pending) return "An actuator command is in progress."
    if (this.uncertain) return "Stop the actuator before using this control."
    const { status, positionLost } = this.current
    if (!status || !this.settings) return "Waiting for actuator status."
    if (positionLost && action === "OPEN")
      return "Home the actuator before using this control."
    return actionReason(action, status, this.settings)
  }

  execute(action: AtcAction): Promise<void> {
    const reason = this.reason(action)
    if (reason) return Promise.reject(new Error(reason))
    // Admission above permits only Stop while a command is pending.
    if (this.pending) this.fail("Interrupted by Stop.")
    const id = this.id()
    const timeout = actionTimeout(action, this.settings, this.current.status)
    return new Promise((resolve, reject) => {
      this.pending = {
        id,
        action,
        acknowledged: false,
        done: false,
        expiresAt: this.clock.now() + timeout,
        resolve,
        reject,
      }
      this.patch({ pending: action, error: null })
      this.send(id, action)
    })
  }

  private fail(error: string) {
    const pending = this.pending
    this.pending = null
    this.patch({ pending: null, error, status: null, positionLost: true })
    pending?.reject(new Error(error))
  }

  /** Chunks may split CRLF lines. Never interpret a suffix of an oversized line. */
  receive(bytes: Uint8Array) {
    if (!this.live) return
    for (const byte of bytes) {
      if (byte === 13) continue
      if (byte === 10) {
        const line = this.line
        this.line = ""
        if (!this.dropping) this.receiveLine(line)
        this.dropping = false
      } else if (this.line.length >= 256 || byte > 127) {
        this.dropping = true
      } else if (!this.dropping) {
        this.line += String.fromCharCode(byte)
      }
    }
  }

  private receiveLine(line: string) {
    if (/^HELLO atc-z1 fw=\S+ reset=\S+ state=UNHOMED$/.test(line)) {
      this.identify(this.identified || this.pending !== null)
      return
    }
    const fault = /^EVT FAULT ([A-Z_]+)$/.exec(line)
    if (fault) {
      this.fail(fault[1])
      if (this.identified && this.settings) this.ask("STATUS")
      return
    }
    if (this.query?.verb === "GET") {
      const parameter = parseParameter(line)
      if (parameter) this.parameters.set(...parameter)
    }
    const reply = /^(ACK|DONE|ERR) (\d{1,9}|-) (\S+)(?: (.*))?$/.exec(line)
    if (!reply) return
    const [, kind, id, verb, details] = reply
    if (kind === "ERR" && id === "-") {
      this.disconnected(verb)
      return
    }
    if (this.query?.id === id) {
      if (kind === "ERR") this.disconnected(verb)
      else if (kind === "DONE" && verb === this.query.verb)
        // Missing details cannot match either PING or STATUS telemetry; GET ignores them.
        this.queryDone(this.query, String(details))
      return
    }
    const pending = this.pending
    if (!pending || pending.id !== id) return
    if (kind === "ERR") {
      this.fail(verb)
      if (this.identified && this.settings) this.ask("STATUS")
      return
    }
    if (verb !== pending.action) return
    if (kind === "ACK") pending.acknowledged = true
    else {
      // ERR was handled above; only ACK and DONE remain.
      if (
        pending.action !== "STOP" &&
        pending.action !== "CLEAR" &&
        !pending.acknowledged
      ) {
        this.uncertain = true
        this.fail("The actuator did not acknowledge the move.")
        return
      }
      pending.done = true
      // Replace any earlier STATUS query so only a post-DONE reply can verify.
      this.ask("STATUS")
    }
  }

  private queryDone(query: Query, details: string) {
    this.query = null
    switch (query.verb) {
      case "PING":
        if (/^atc-z1 fw=\S+$/.test(details)) this.identify(false)
        else this.disconnected("Unexpected actuator identity.")
        return
      case "GET":
        this.settings = readSettings(this.parameters)
        if (!this.settings) {
          this.disconnected("Incomplete actuator settings.")
          return
        }
        this.ask("STATUS")
        return
      case "STATUS": {
        const status = parseStatus(details)
        if (!status) {
          this.disconnected("Invalid actuator status.")
          return
        }
        if (this.initialStatus) {
          this.initialStatus = false
          this.patch({
            status,
            positionLost: status.state !== "CLOSED" && status.state !== "OPEN",
          })
        } else this.patch({ status })
        const pending = this.pending
        if (!pending?.done) return
        if (!verifiesAction(pending.action, status, this.settings)) {
          this.uncertain = true
          this.fail("Actuator telemetry did not confirm the command.")
          return
        }
        this.pending = null
        this.uncertain = false
        this.patch({
          pending: null,
          positionLost: pending.action === "STOP" || pending.action === "CLEAR",
        })
        pending.resolve()
        if (this.identified && !this.settings) this.ask("GET")
      }
    }
  }
}
