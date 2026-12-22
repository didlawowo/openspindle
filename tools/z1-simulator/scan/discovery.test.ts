import { session } from "./session.ts"
import { explore } from "./exploration.ts"
import workshop from "./workshop-camera.json" with { type: "json" }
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
  Discovery,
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

test("Stop on disagreeing surface samples before any interior check", () => {
  let count = 0
  const result = explore(Discovery.parse(workshop), (x, y) => {
    const height = ++count === 1 ? 6 : 5
    return { x, y, height, kind: "contact", centre: [x, y, height + 2] }
  })
  assert.equal(count, 2)
  assert.equal(result.status, "stopped")
  assert.deepEqual(result.measured, [])
  assert.equal(result.glb, undefined)
  const sim = session("empty")
  assert.equal(sim.capture(Discovery.parse(workshop)).samples.length, 1)
  assert.throws(() => sim.point(20, 20))
})

test("A wrong optical estimate or two different floor levels stop the replay", () => {
  const scene = Discovery.parse(workshop)
  let count = 0
  const mismatch = explore(scene, (x, y) => ({
    kind: "contact",
    x,
    y,
    height: 3,
    centre: [x, y, 5],
  }))
  assert.equal(mismatch.samples.length, 1)
  assert.equal(mismatch.status, "stopped")
  assert.equal(mismatch.glb, undefined)
  const levels = [7, 7, 6, 6, 9, 9, 0, 1]
  const different = explore(scene, (x, y) => {
    const height = levels[count++]
    return { x, y, height, kind: "contact", centre: [x, y, height + 2] }
  })
  assert.equal(count, 8)
  assert.equal(different.status, "stopped")
  assert.equal(different.glb, undefined)
})
