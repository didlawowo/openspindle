import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { test } from "node:test"
import {
  bindCalibration,
  requestReview,
  cancelReview,
  syncReview,
} from "../../../electron/main/probe-files.ts"
import { Status } from "../../../src/platform/contract/probe-review.ts"
import { validateGlb } from "../../../src/formats/models/glb.ts"
import { scanBed } from "./scan-bed.ts"

test("Only a local calibration can stage the four-corner Job", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "z1-scan-"))
  const old = process.env.OPENSPINDLE_PROBE_DIR
  process.env.OPENSPINDLE_PROBE_DIR = dir
  t.after(() => {
    if (old === undefined) delete process.env.OPENSPINDLE_PROBE_DIR
    else process.env.OPENSPINDLE_PROBE_DIR = old
    rmSync(dir, { recursive: true, force: true })
  })
  const at = Date.now()
  const token = crypto.randomUUID()
  const step = {
    start: [125, 35],
    corner: "front-left",
    distance: [30, 30],
    depth: 2,
    diameter: 2,
  }
  const status = Status.parse({
    at,
    simulator: true,
    state: "reviewable",
    reason: "",
    offer: { ...step, token },
    camera: {
      at,
      stocks: 1,
      obstacles: 0,
      plans: Array.from({ length: 4 }, () => step),
      edgeError: [1, 1],
    },
    discovery: {
      at,
      origin: [0, 0],
      lens: [0, 100],
      blanks: [
        {
          id: 1,
          min: [20, 20],
          max: [140, 120],
          lensY: [0, 0],
          openings: [],
          clipped: false,
        },
      ],
      obstacles: [],
    },
    motionAuthorized: false,
  })
  syncReview(status)
  const signal = new AbortController().signal
  const request = () => scanBed(undefined, 0, signal)
  await assert.rejects(request)
  const raw = {
    token,
    checkedAt: at,
    source: "simulator",
    orientation: 90,
    probeInspected: true,
    signalTransitionChecked: true,
    ring: 20,
    spans: Array.from({ length: 3 }, () => [18, 18]),
    marks: [
      [0, 0],
      [160, 0],
      [0, 160],
      [160, 160],
      [80, 80],
    ].map((bed) => ({ bed, image: bed })),
  }
  const save = (data: object) =>
    writeFileSync(join(dir, "calibration.json"), JSON.stringify(data))
  assert.throws(() => requestReview(token, "contour"))
  save({ ...raw, source: "controller" })
  await assert.rejects(request)
  save({ ...raw, checkedAt: at - 1800001 })
  await assert.rejects(request)
  save({ ...raw, spans: [...raw.spans, [17, 18]] })
  await assert.rejects(request)
  save({ ...raw, token: crypto.randomUUID() })
  await assert.rejects(request)
  save({
    ...raw,
    marks: raw.marks.map((m, i) => (i === 4 ? { ...m, image: [82, 80] } : m)),
  })
  await assert.rejects(request)
  // The bounding box contains (125,35), the sloping edge does not.
  save({
    ...raw,
    marks: [
      [0, 55],
      [105, 0],
      [160, 105],
      [55, 160],
      [80, 80],
    ].map((bed) => ({ bed, image: bed })),
  })
  await assert.rejects(request)
  assert.throws(() => requestReview(token, "contour"))
  save(raw)
  const result = await request()
  assert.equal(result.state, "no_receipt")
  const proposal = syncReview(status).proposal
  assert.ok(proposal?.calibration)
  assert.equal(proposal.contour, true)
  assert.ok("id" in result && result.id === proposal.id)
  await assert.rejects(request)
  save({ ...raw, orientation: 180 })
  assert.throws(() => syncReview({ ...status, checking: proposal.calibration }))

  const initial = {
    ...status,
    at: Date.now(),
    offer: { ...status.offer!, token: crypto.randomUUID() },
    photoAvailable: true,
    discovery: undefined,
    camera: undefined,
  }
  syncReview(initial)
  const { token: previous, ...measurements } = raw
  assert.notEqual(previous, initial.offer.token)
  bindCalibration(measurements)
  const stop = new AbortController()
  const abandoned = scanBed(undefined, 2, stop.signal)
  const pending = syncReview(initial).proposal!
  stop.abort()
  await assert.rejects(abandoned)
  assert.equal(syncReview(initial).proposal, null)
  assert.throws(() =>
    syncReview({ ...initial, pendingId: pending.id, claim: true })
  )
  initial.offer.token = crypto.randomUUID()
  syncReview(initial)
  bindCalibration(measurements)
  const scan = scanBed(undefined, 2, signal)
  const photo = syncReview(initial).proposal!
  assert.equal(photo.photo, true)
  const capturedAt = Date.now()
  const fresh = {
    ...status,
    at: capturedAt,
    camera: { ...status.camera!, at: capturedAt },
    discovery: { ...status.discovery!, at: capturedAt },
    photoLink: { token: initial.offer.token, id: photo.id },
    offer: { ...initial.offer, token: crypto.randomUUID() },
  }
  syncReview(fresh)
  const final = await scan
  const second = syncReview({ ...fresh, at: Date.now() }).proposal
  assert.ok(second?.calibration)
  assert.equal(second.photoId, photo.id)
  assert.ok("id" in final && final.id === second.id)
  assert.equal(final.state, "no_receipt")
  const claim = {
    ...fresh,
    pendingId: second.id,
    checking: second.calibration,
    claim: true,
  }
  assert.ok(syncReview(claim).enabled)
  assert.equal(cancelReview(second.id), false)
  assert.throws(() => syncReview(claim))
  const other = {
    ...status,
    at: Date.now(),
    offer: { ...initial.offer, token: crypto.randomUUID() },
  }
  syncReview(other)
  bindCalibration(measurements)
  const controller = new AbortController()
  const interrupted = scanBed(undefined, 2, controller.signal)
  const staged = syncReview(other).proposal!
  controller.abort()
  await assert.rejects(interrupted)
  assert.equal(syncReview(other).proposal, null)
  assert.throws(() =>
    syncReview({
      ...other,
      pendingId: staged.id,
      claim: true,
      checking: staged.calibration,
    })
  )
  assert.equal((await scanBed(second.id, 0, signal)).state, "no_receipt")
})

test("scan_bed over stdio explores the three virtual blanks", async (t) => {
  const child = spawn(process.execPath, [
    "tools/z1-simulator/scan/mcp.ts",
    "workshop",
  ])
  t.after(() => {
    child.kill()
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function rpc(method: string, params: object, id?: number) {
    const body = JSON.stringify({ jsonrpc: "2.0", id, method, params })
    child.stdin.write(body + "\n")
    if (id) {
      const line = await lines.next()
      assert.ok(!line.done)
      return JSON.parse(line.value)
    }
  }
  await rpc(
    "initialize",
    {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
    1
  )
  await rpc("notifications/initialized", {})
  const call = await rpc("tools/call", { name: "scan_bed", arguments: {} }, 2)
  const scan = JSON.parse(call.result.content[0].text)
  assert.equal(scan.motionAuthorized, false)
  assert.equal(scan.observations, 12)
  assert.deepEqual(scan.modeled, [1, 2, 3])
  assert.equal(scan.measured[2].features[0].depth, 5)
  validateGlb(readFileSync(scan.path), 8000000)
})
