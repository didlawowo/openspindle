/** Wire vocabulary of the ATC actuator (docs/atc-actuator.md). */
export type AtcAction = "HOME" | "OPEN" | "CLOSE" | "CLEAR" | "STOP"

export type AtcStatus = {
  state:
    "UNHOMED" | "HOMING" | "CLOSED" | "OPENING" | "OPEN" | "CLOSING" | "FAULT"
  position: number
  target: number
  home: boolean
  openSensor: boolean
  motor: boolean
  fault: string | null
}

export type AtcSettings = {
  openSteps: number
  speed: number
  accel: number
  homeSpeed: number
  homeMaxSteps: number
  homeBackoffMax: number
  homeOvertravel: number
  moveTimeoutMs: number
  openSensorEnabled: boolean
}

export function parseStatus(details: string): AtcStatus | null {
  const match =
    /^state=(UNHOMED|HOMING|CLOSED|OPENING|OPEN|CLOSING|FAULT) pos=(-?\d+) target=(-?\d+) home=([01]) open_sensor=([01]) motor=(on|off) fault=([A-Z_]+|none)$/.exec(
      details
    )
  if (!match) return null
  const position = Number(match[2])
  const target = Number(match[3])
  if (!Number.isSafeInteger(position) || !Number.isSafeInteger(target))
    return null
  return {
    state: match[1] as AtcStatus["state"],
    position,
    target,
    home: match[4] === "1",
    openSensor: match[5] === "1",
    motor: match[6] === "on",
    fault: match[7] === "none" ? null : match[7],
  }
}

export function parseParameter(line: string): [string, number] | null {
  const match =
    /^PARAM ([a-z_]+)=(-?\d+) default=-?\d+ min=-?\d+ max=-?\d+$/.exec(line)
  if (!match) return null
  const value = Number(match[2])
  return Number.isSafeInteger(value) ? [match[1], value] : null
}

export function readSettings(
  values: ReadonlyMap<string, number>
): AtcSettings | null {
  const openSteps = values.get("open_steps")
  const speed = values.get("speed")
  const accel = values.get("accel")
  const homeSpeed = values.get("home_speed")
  const homeMaxSteps = values.get("home_max_steps")
  const homeBackoffMax = values.get("home_backoff_max")
  const homeOvertravel = values.get("home_overtravel")
  const moveTimeoutMs = values.get("move_timeout_ms")
  const openSensorEnabled = values.get("open_sensor_enabled")
  if (
    openSteps === undefined ||
    openSteps <= 0 ||
    speed === undefined ||
    speed <= 0 ||
    accel === undefined ||
    accel <= 0 ||
    homeSpeed === undefined ||
    homeSpeed <= 0 ||
    homeMaxSteps === undefined ||
    homeMaxSteps <= 0 ||
    homeBackoffMax === undefined ||
    homeBackoffMax < 0 ||
    homeOvertravel === undefined ||
    homeOvertravel < 0 ||
    moveTimeoutMs === undefined ||
    moveTimeoutMs <= 0 ||
    (openSensorEnabled !== 0 && openSensorEnabled !== 1)
  )
    return null
  return {
    openSteps,
    speed,
    accel,
    homeSpeed,
    homeMaxSteps,
    homeBackoffMax,
    homeOvertravel,
    moveTimeoutMs,
    openSensorEnabled: openSensorEnabled === 1,
  }
}

/** Upper bound for all firmware phases, with transport and verification margin. */
export function actionTimeout(
  action: AtcAction,
  settings: AtcSettings | null,
  status: AtcStatus | null
): number {
  // Stop and Clear have a fixed wire deadline, even without live settings.
  if (action === "STOP" || action === "CLEAR") return 2000
  if (!settings || !status) throw new Error("Waiting for actuator status.")
  const phase = (steps: number, speed: number) =>
    Math.ceil(
      (steps * 1000) / speed + (settings.speed * 1000) / settings.accel
    ) + settings.moveTimeoutMs
  if (action === "HOME") {
    const speed = Math.min(settings.homeSpeed, settings.speed)
    return (
      2000 +
      phase(settings.homeBackoffMax, speed) +
      phase(settings.homeMaxSteps, speed) +
      phase(settings.homeOvertravel, settings.speed)
    )
  }
  if (action === "OPEN")
    return (
      2000 +
      phase(Math.abs(settings.openSteps - status.position), settings.speed)
    )
  // Only Close remains after the early returns above.
  return 2000 + phase(Math.abs(status.position), settings.speed)
}

export function actionReason(
  action: AtcAction,
  status: AtcStatus,
  settings: AtcSettings
): string | null {
  switch (action) {
    case "STOP":
      return null
    case "CLEAR":
      return status.state === "FAULT" ? null : "No actuator fault to clear."
    case "HOME":
      if (status.state !== "UNHOMED" && status.state !== "CLOSED")
        return "Close the collet or clear the actuator fault before homing."
      if (settings.openSensorEnabled && status.openSensor)
        return "The collet open switch is pressed."
      return null
    case "OPEN":
      if (status.state !== "CLOSED" || !status.home)
        return "Home the actuator before opening the collet."
      return null
    case "CLOSE":
      return status.state === "OPEN" ? null : "The collet is not open."
  }
}

/** DONE alone never verifies a move: a fresh STATUS must confirm the result. */
export function verifiesAction(
  action: AtcAction,
  status: AtcStatus,
  settings: AtcSettings | null
): boolean {
  switch (action) {
    case "HOME":
    case "CLOSE":
      return (
        status.state === "CLOSED" &&
        status.position === 0 &&
        status.home &&
        status.fault === null
      )
    case "OPEN":
      return (
        settings !== null &&
        status.state === "OPEN" &&
        status.position === settings.openSteps &&
        !status.home &&
        (!settings.openSensorEnabled || status.openSensor) &&
        status.fault === null
      )
    case "STOP":
      return (
        !status.motor &&
        (status.state === "UNHOMED" || status.state === "FAULT")
      )
    case "CLEAR":
      return (
        status.state === "UNHOMED" && status.fault === null && !status.motor
      )
  }
}
