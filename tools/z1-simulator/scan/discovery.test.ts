import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  readStatus,
  requestReview,
  syncReview,
} from "../../../electron/main/probe-files.ts"
import {
  Status,
  REVIEW_MS,
} from "../../../src/platform/contract/probe-review.ts"

test("A camera-only Job accepts one photo request and expires observations independently", (t) => {
  const old = process.env.OPENSPINDLE_PROBE_DIR
  const dir = mkdtempSync(join(tmpdir(), "z1-photo-"))
  process.env.OPENSPINDLE_PROBE_DIR = dir
  t.after(() => {
    if (old === undefined) delete process.env.OPENSPINDLE_PROBE_DIR
    else process.env.OPENSPINDLE_PROBE_DIR = old
    rmSync(dir, { recursive: true, force: true })
  })
  const token = crypto.randomUUID()
  const status = Status.parse({
    at: Date.now(),
    state: "blocked",
    reason: "",
    offer: null,
    photoAvailable: true,
    photoToken: token,
    simulator: true,
    motionAuthorized: false,
  })
  syncReview(status)
  assert.throws(() => requestReview(token, "corner"))
  assert.throws(() => requestReview(token, "contour"))
  requestReview(token, "photo")
  assert.equal(syncReview(status).proposal?.photo, true)
  assert.throws(() => requestReview(token, "photo"))
  const discovery = {
    at: Date.now(),
    origin: [0, 0] as [number, number],
    lens: [0, 100] as [number, number],
    blanks: [],
    obstacles: [],
  }
  syncReview({ ...status, discovery })
  assert.deepEqual(readStatus().discovery, discovery)
  discovery.at -= REVIEW_MS
  syncReview({ ...status, discovery })
  assert.equal(readStatus().discovery, undefined)
})
