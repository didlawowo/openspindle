import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import {
  readReceipt,
  readStatus,
  requestReview,
} from "../../../electron/main/probe-files.ts"
import { envelope } from "./envelope.ts"

// Exactly one proposal. Polling observes the receipt, never the machine.
// A resumed call cannot request a replacement even if the ID is unknown.
export async function scanBed(
  id: string | undefined,
  seconds: number,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  if (!id) {
    const status = readStatus()
    if (!status.camera || !status.discovery || !status.offer)
      return { state: "needs_local_photo_or_setup", reason: status.reason }
    id = requestReview(status.offer.token, "scan").id
  }
  const deadline = Date.now() + seconds * 1000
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
