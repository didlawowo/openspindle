import { test } from "node:test"
import assert from "node:assert/strict"
import { validateGlb, glbStats } from "../../../src/formats/models/glb.ts"
import { session } from "./session.ts"

const grid = { left: 10, front: 10, columns: 32, rows: 32, pitch: 5 }

for (const scene of ["pair", "shifted"] as const) {
  test("Unknown " + scene + " stock, support opening and GLB", () => {
    const { summary, glb, samples } = session(scene).scan(grid)
    const x = scene === "pair" ? 25 : 33.5,
      y = scene === "pair" ? 35 : 27
    assert.ok("estimatedStocks" in summary)
    assert.equal(summary.estimatedStocks.length, 2)
    const [a, b] = summary.estimatedStocks
    assert.deepEqual(a.min, [x, y, 0])
    assert.deepEqual(a.max, [x + 65, y + 80, 6])
    assert.deepEqual(b.min, [x + 85, y + 10, 0])
    assert.deepEqual(b.max, [x + 125, y + 70, 9])
    assert.equal(a.volumeMm3, (65 * 80 - 25 * 25) * 6)
    assert.equal(b.volumeMm3, 40 * 60 * 9)
    assert.equal(summary.estimatedOpenings.length, 1)
    assert.deepEqual(summary.estimatedOpenings[0].min, [x + 20, y + 25, 0])
    assert.deepEqual(summary.estimatedOpenings[0].max, [x + 45, y + 50, 0])
    assert.ok(samples.some((s) => s.kind === "excluded"))
    assert.ok(summary.refinements > 0)
    assert.ok(glb)
    validateGlb(glb, 8_000_000)
    assert.ok(glbStats(glb).triangles > 0)
  })
}
for (const fault of ["alarm", "missing", "drift"] as const) {
  test("Latch " + fault + " without a model or another touch", () => {
    const sim = session("pair", fault)
    const result = sim.scan(grid)
    assert.equal(result.summary.status, "stopped")
    assert.deepEqual(
      result.samples.map((p) => p.kind),
      ["contact", "fault"]
    )
    assert.equal(result.glb, undefined)
    assert.throws(() => sim.point(20, 20))
    assert.equal(sim.status().remaining, 9998)
  })
}
test("Bound requests, avoid fixtures and preserve partial crops", () => {
  const sim = session("pair")
  assert.throws(() => sim.scan({ ...grid, columns: 33 }))
  assert.throws(() => sim.point(NaN, 60))
  assert.equal(sim.status().remaining, 10000)
  assert.equal(sim.point(106, 138).kind, "excluded")
  const crop = sim.scan({ ...grid, left: 30, front: 45, columns: 3, rows: 3 })
  assert.ok("estimatedStocks" in crop.summary)
  assert.equal(crop.summary.estimatedStocks[0].partial, true)
  assert.equal(crop.summary.estimatedOpenings.length, 0)
  const empty = session("empty").scan({ ...grid, columns: 4, rows: 5 })
  assert.equal(empty.glb, undefined)
  assert.ok("estimatedStocks" in empty.summary)
  assert.deepEqual(empty.summary.estimatedStocks, [])
})

test("Assign two through openings and one blind pocket to three different blanks", () => {
  const { summary, glb } = session("workshop").scan(grid)
  assert.ok("estimatedStocks" in summary)
  assert.deepEqual(
    summary.estimatedStocks.map((s) => s.volumeMm3),
    [30900, 27450, 10850]
  )
  assert.deepEqual(
    summary.cavities.map((c) => [c.stockId, c.kind, c.depth, c.min, c.max]),
    [
      [1, "blind", 5, [120, 45, 4], [145, 75, 9]],
      [2, "through", 6, [45, 60, 0], [70, 85, 6]],
      [3, "through", 7, [35, 135, 0], [60, 150, 7]],
    ]
  )
  assert.equal(summary.estimatedOpenings.length, 2)
  assert.ok(glb)
  validateGlb(glb, 8_000_000)
})
