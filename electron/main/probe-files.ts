/** Shared by Electron main and the local stdio server. No renderer import. */
import { calibrate, calibrationDigest, references } from "./scan-calibration.ts"
import { randomUUID } from "node:crypto"
import {
  lstatSync,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  renameSync,
  constants,
  fstatSync,
} from "node:fs"
import { join, isAbsolute } from "node:path"
import {
  SharedGrid,
  Proposal,
  Receipt,
  Status,
  FRESH,
  REVIEW_MS,
} from "../../src/platform/contract/probe-review.ts"
import type {
  ProbeStatus,
  ProbeReceipt,
} from "../../src/platform/contract/probe-review.ts"

function directory() {
  const path = process.env.OPENSPINDLE_PROBE_DIR
  if (!path || !isAbsolute(path) || !process.getuid)
    throw new Error("Private POSIX probe directory required")
  const stat = lstatSync(path)
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0
  )
    throw new Error("Probe directory must be private and owner-only")
  return path
}
function read(name: string, limit = 32768): unknown {
  const file = openSync(
    join(directory(), name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  )
  try {
    const stat = fstatSync(file)
    if (!stat.isFile() || stat.size > limit)
      throw new Error("Invalid probe record")
    return JSON.parse(readFileSync(file, "utf8"))
  } finally {
    closeSync(file)
  }
}
function publish(name: string, record: unknown) {
  const dir = directory()
  const tmp = join(dir, randomUUID() + ".tmp")
  writeFileSync(tmp, JSON.stringify(record), { flag: "wx", mode: 0o600 })
  renameSync(tmp, join(dir, name))
}
export function readStatus() {
  const status = Status.parse(read("status.json"))
  const age = Date.now() - status.at
  if (age < 0 || age > FRESH) throw new Error("Stale Job view")
  if (
    status.discovery &&
    (Date.now() < status.discovery.at ||
      Date.now() - status.discovery.at >= REVIEW_MS)
  )
    delete status.discovery
  return status
}
// Local operator utility only. Never expose calibration writes via MCP.
export function bindCalibration(raw: unknown) {
  const status = readStatus()
  if (
    !status.offer ||
    status.state !== "reviewable" ||
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    "token" in raw
  )
    throw Error("Review setup and supply unbound local measurements")
  const data = { ...raw, token: status.offer.token }
  const { calibration } = references(data, status)
  publish("calibration.json", data)
  return calibration
}

export function localReferences(status: ProbeStatus, photoId?: string) {
  return references(read("calibration.json"), status, photoId).calibration
}

export function requestReview(
  token: string,
  mode: "corner" | "contour" | "photo" | "scan" = "corner",
  photoId?: string
) {
  const status = readStatus()
  const contour = mode === "contour" || mode === "scan"
  if (mode === "photo" && !status.photoAvailable)
    throw Error("Camera not available")
  if (mode === "corner" && status.simulator) throw Error("Camera review only")
  const photoOnly =
    mode === "photo" &&
    status.state === "blocked" &&
    status.photoToken === token
  if (
    !photoOnly &&
    (status.state !== "reviewable" || status.offer?.token !== token)
  )
    throw new Error("No matching reviewable operation")
  if (
    contour &&
    (!status.camera ||
      Date.now() < status.camera.at ||
      Date.now() - status.camera.at >= REVIEW_MS)
  )
    throw Error("No fresh camera survey")
  if (photoId && status.photoLink?.id !== photoId)
    throw Error("Different capture")
  const calibration = contour
    ? calibrate(read("calibration.json"), status, photoId)
    : undefined
  const proposal = Proposal.parse({
    ...(calibration ? { calibration, photoId } : {}),
    id: randomUUID(),
    token,
    at: Date.now(),
    ...(mode === "photo" ? { photo: true } : {}),
    ...(contour ? { contour: true } : {}),
  })
  writeFileSync(
    join(directory(), token + ".request"),
    JSON.stringify(proposal),
    { flag: "wx", mode: 0o600 }
  )
  return proposal
}
// Exclusive creation orders a local start against concurrent MCP cancellation.
// Once claimed, only the operator can stop the job.
function decide(id: string, decision: "cancel" | "start") {
  try {
    writeFileSync(
      join(directory(), Proposal.shape.id.parse(id) + ".decision"),
      JSON.stringify(decision),
      { flag: "wx", mode: 0o600 }
    )
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false
    throw error
  }
}
export function cancelReview(id: string) {
  return decide(id, "cancel")
}
function decided(id: string) {
  try {
    read(Proposal.shape.id.parse(id) + ".decision")
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
    throw error
  }
}

export function syncReview(status: ProbeStatus) {
  if (!process.env.OPENSPINDLE_PROBE_DIR)
    return { enabled: false, proposal: null }
  if (status.checking) {
    const digest = calibrationDigest(read("calibration.json"))
    if (
      digest !== status.checking.digest ||
      Date.now() >= status.checking.expires
    )
      throw Error("Calibration changed or expired")
  }
  if (status.claim) {
    if (!status.pendingId || !decide(status.pendingId, "start"))
      throw Error("Review withdrawn or already used")
    return { enabled: true, proposal: null }
  }
  if (
    status.pendingId &&
    decided(status.pendingId) &&
    read(status.pendingId + ".decision") !== "start"
  )
    throw Error("Review withdrawn")
  publish("status.json", status)
  const token = status.offer?.token ?? status.photoToken
  if (token) {
    try {
      const proposal = Proposal.parse(read(token + ".request"))
      if (decided(proposal.id)) return { enabled: true, proposal: null }
      if (proposal.contour && !proposal.calibration)
        throw Error("Missing contour calibration")
      if (proposal.calibration) {
        const actual = calibrate(
          read("calibration.json"),
          status,
          proposal.photoId
        )
        if (
          !proposal.contour ||
          proposal.photo ||
          JSON.stringify(actual) !== JSON.stringify(proposal.calibration)
        )
          throw Error("Invalid calibrated proposal")
      }
      const age = Date.now() - proposal.at
      if (
        proposal.token === token &&
        (status.offer || (proposal.photo && !proposal.contour)) &&
        age >= 0 &&
        age < REVIEW_MS
      )
        return { enabled: true, proposal }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }
  return { enabled: true, proposal: null }
}
export function saveReceipt(value: ProbeReceipt) {
  const receipt = Receipt.parse(value)
  publish(receipt.id + ".result", receipt)
  return true
}
export function readReceipt(id: string) {
  const key = Proposal.shape.id.parse(id)
  const receipt = Receipt.parse(read(key + ".result"))
  if (receipt.id !== key) throw new Error("Wrong probe result")
  return receipt
}

export function publishGrid(value: unknown) {
  const data = SharedGrid.parse(value)
  publish(data.run + ".grid", data)
  return true
}
export function readGrid(run: string) {
  const key = SharedGrid.shape.run.parse(run)
  const data = SharedGrid.parse(read(key + ".grid", 512 * 1024))
  if (data.run !== key) throw Error("Wrong run")
  return data
}
