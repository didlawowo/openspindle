import { simulateCorners } from "./corners.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { SimulatedZ1 } from "../device.ts"
import { FRAME_TYPES } from "../../../src/machine/firmware/makera/codec.ts"
import { MakeraMeasurements } from "../../../src/machine/firmware/makera/measurements.ts"
import { SharedGrid } from "../../../src/platform/contract/probe-review.ts"
import { detectGrid } from "./grid.ts"
import { validateGlb } from "../../../src/formats/models/glb.ts"

test("In-process Z1 vertical moves, contact reports and grid reconstruction", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100000 })
  const parser = new MakeraMeasurements()
  const read = (s: string) => parser.read(s, null, Date.now())
  let reply = ""
  let touches = 0
  const sim = new SimulatedZ1(
    {
      model: 3,
      atc: false,
      bedClean: false,
      homed: true,
      tool: 9999,
      anchors: [-190, -190, 20, 20],
      speed: 1000,
      lineMs: 1,
      noDoneSnapshot: false,
      failAtLine: null,
      dropLine: null,
      dropAcks: null,
      otherFile: false,
      estop: false,
      transfer: { md5Challenge: false, placeholderMd5: false, corrupt: false },
      truth: null,
      probeSurface: (mx, my) => {
        const x = mx + 180,
          y = my + 180
        if (x >= 10 && x <= 40 && y >= 10 && y <= 50)
          return x >= 20 && x <= 30 && y >= 20 && y <= 35 ? -70 : -62
        if (x >= 60 && x <= 90 && y >= 10 && y <= 45)
          return x >= 70 && x <= 80 && y >= 20 && y <= 30 ? -66 : -61
        return -70
      },
    },
    (_, payload) => {
      reply +=
        typeof payload === "string"
          ? payload
          : new TextDecoder().decode(payload)
    },
    () => {}
  )
  t.after(() => sim.dispose())
  const execute = (code: string) => {
    reply = ""
    sim.receive({
      type: FRAME_TYPES.command,
      payload: new TextEncoder().encode(code),
    })
    t.mock.timers.tick(250)
    assert.match(reply, /^ok$/m)
    return reply
  }
  // No external port. Map actual PRB replies to the Z1 grid report format
  // to exercise the parser's descending Y and machine-origin conventions.
  read(
    "Probe start ht: 2 mm, start MCS x,y: -180,-180, rectangular bed width,height in mm: 100,60, grid size: 21x13"
  )
  for (let j = 0; j < 13; j++)
    for (let k = 0; k < 21; k++) {
      const x = -180 + 5 * (j % 2 ? 20 - k : k),
        y = -180 + 5 * j
      execute("G53 G0 X" + x + " Y" + y)
      const report = execute("G38.2 Z-70 F90")
      const hit = /\[PRB:([^,]+),([^,]+),([^:]+):1\]/.exec(report)
      assert.ok(hit)
      assert.equal(Number(hit[1]), x)
      assert.equal(Number(hit[2]), y)
      read("DEBUG: X" + hit[1] + ", Y" + hit[2] + ", Z" + (Number(hit[3]) + 70))
      touches++
      execute("G53 G0 Z-5")
    }
  assert.equal(touches, 273)
  read("Probe completed.")
  const value = SharedGrid.parse({
    source: "simulator",
    run: crypto.randomUUID(),
    grid: parser.list[0],
  })
  const result = detectGrid(value)
  assert.deepEqual(
    result.estimatedStocks.map((s) => s.volumeMm3),
    [(35 * 45 - 15 * 20) * 8, 35 * 40 * 9 - 15 * 15 * 5]
  )
  assert.deepEqual(
    result.cavities.map((c) => [c.stockId, c.kind, c.depth]),
    [
      [1, "through", 8],
      [2, "blind", 5],
    ]
  )
  assert.ok(result.glb)
  validateGlb(result.glb, 8_000_000)
  assert.throws(() =>
    detectGrid({
      ...value,
      grid: {
        ...value.grid,
        xCoordinates: value.grid.xCoordinates.map(() => 0),
      },
    })
  )
  value.grid.heights[0][0] = null
  assert.throws(() => SharedGrid.parse(value))
})

test("A diagonal leak, a missing sample or a single noisy pit cannot certify a cavity", () => {
  const values = Array.from({ length: 7 }, (_, y) =>
    Array.from({ length: 7 }, (_cell, x) =>
      x === 0 || x === 6 || y === 0 || y === 6 ? 0 : 6
    )
  )
  const coords = [0, 5, 10, 15, 20, 25, 30]
  const data = SharedGrid.parse({
    run: crypto.randomUUID(),
    source: "simulator",
    grid: {
      kind: "grid",
      start: [0, 0],
      width: 30,
      depth: 30,
      columns: 7,
      rows: 7,
      heights: values,
      xCoordinates: coords,
      yCoordinates: coords,
      status: "completed",
      range: 6,
      line: null,
      at: 1,
    },
  })
  const heights = data.grid.heights
  heights[2][2] = 0
  assert.equal(detectGrid(data).cavities.length, 0)
  heights[2][3] = 0.015
  assert.equal(detectGrid(data).cavities.length, 1)
  heights[1][1] = 0
  assert.equal(detectGrid(data).cavities.length, 0)
  heights[1][1] = null
  assert.throws(() => detectGrid(data))
})

test("Queued four-corner travel requires each lift, approach and synchronization", () => {
  const program = [
    [4, -145, -145],
    [3, -55, -145],
    [2, -55, -75],
    [1, -145, -75],
  ]
    .map(
      ([corner, x, y]) => `M6 T9999
G53 G0 Z-3
G53 G0 X${x} Y${y}
M400
M480.${corner} D2 X30 Y30 Z2`
    )
    .join("\n")
  const stock: { min: [number, number]; max: [number, number] } = {
    min: [-160, -160],
    max: [-40, -60],
  }
  let intermediate = false
  const result = simulateCorners(program, stock, -65, ([x, y, z]) => {
    if (z === -3 && x < -50 && x > -100 && Math.abs(x - y) < 0.001)
      intermediate = true
  })
  assert.ok(intermediate)
  assert.equal(
    result.flatMap((m) => (m.kind === "contacts" ? m.contacts : [])).length,
    24
  )
  for (const line of ["M6 T9999", "G53 G0 Z-3", "M400", "G53 G0 X-55 Y-145"])
    assert.throws(() => simulateCorners(program.replace(line, ""), stock, -65))
})
