import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import {
  cancelReview,
  localReferences,
  readReceipt,
  readStatus,
  requestReview,
} from "../../../electron/main/probe-files.ts"
import { envelope } from "./envelope.ts"

// A single request for each local review. Only an observation tagged by the
// approved photo request and the same setup may advance to the second review.
// A resumed call cannot request a replacement even if the ID is unknown.
export async function scanBed(
  id: string | undefined,
  seconds: number,
  signal: AbortSignal
) {
  let pending: string | undefined
  try {
    return await runScan(id, seconds, signal, (value) => {
      pending = value
    })
  } finally {
    if (signal.aborted && pending) cancelReview(pending)
  }
}
async function runScan(
  id: string | undefined,
  seconds: number,
  signal: AbortSignal,
  track: (id: string) => void
) {
  signal.throwIfAborted()
  const deadline = Date.now() + seconds * 1000
  if (!id) {
    let status = readStatus()
    let photoId: string | undefined
    if (
      !status.discovery &&
      status.state === "reviewable" &&
      status.offer &&
      status.photoAvailable &&
      seconds > 0
    ) {
      const initial = localReferences(status)
      const photo = requestReview(status.offer.token, "photo")
      photoId = photo.id
      track(photo.id)
      for (;;) {
        await sleep(500, undefined, { signal })
        if (Date.now() >= deadline || Date.now() - photo.at >= 120000)
          return { state: "photo_timeout", photoId }
        status = readStatus()
        if (
          status.state === "offline" ||
          status.state === "running" ||
          status.state === "ended"
        )
          return { state: "interrupted", photoId }
        if (status.discovery) break
      }
      if (
        status.photoLink?.id !== photoId ||
        status.photoLink.token !== photo.token ||
        status.discovery.at < photo.at
      )
        return { state: "different_capture", photoId }
      if (!status.offer || !status.camera)
        return { state: "no_safe_offer", photoId }
      if (localReferences(status, photoId).digest !== initial.digest)
        return { state: "calibration_changed", photoId }
    }
    if (!status.camera || !status.discovery || !status.offer)
      return { state: "needs_local_photo_or_setup", reason: status.reason }
    signal.throwIfAborted()
    id = requestReview(status.offer.token, "scan", photoId).id
    track(id)
  }
  for (;;) {
    signal.throwIfAborted()
    try {
      const record = readReceipt(id)
      if (!record.calibration || !record.contour)
        return { id, state: "unverified" }
      if (record.outcome !== "completed")
        return { id, state: record.outcome, source: record.source }
      const { extras, glb } = envelope([record])
      const path = join(
        mkdtempSync(join(tmpdir(), "openspindle-bed-")),
        "exterior.glb"
      )
      writeFileSync(path, glb, { flag: "wx", mode: 0o600 })
      return {
        id,
        state: "completed",
        path,
        calibration: record.calibration,
        ...extras,
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        return { id, state: "unverified" }
    }
    if (Date.now() >= deadline)
      return { id, state: "no_receipt", next: "Inspect Job. Resume by ID." }
    await sleep(500, undefined, { signal })
  }
}
