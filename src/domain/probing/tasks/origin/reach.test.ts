import { describe, expect, test } from "vitest"
import type { Solid } from "../../../fixtures/solids"
import { cornerDescents, cornerHazards, PLACEMENT_MARGIN } from "./reach"
import type { BedTravel, CornerRun } from "./reach"

/** Aluminium 150 × 100 × 5 on the MDF bed, its front-left corner at X 20 Y 30. */
const stock: Solid = { name: "the stock", min: [20, 30, 0], max: [170, 130, 5] }
const travel: BedTravel = { origin: [-12, -12], size: [200, 200] }

/** A back-left corner probed from 15 mm in, with 30 mm distances, a 2 mm deep side, a 2 mm ball. */
const run = (fields: Partial<CornerRun> = {}): CornerRun => ({
  start: [35, 115],
  corner: "back-left",
  distance: [30, 30],
  depth: 2,
  ball: 2,
  ...fields,
})

describe("cornerDescents", () => {
  test("the probe comes down out from each side of the corner it probes", () => {
    expect(cornerDescents(run())).toEqual([
      [5, 115],
      [35, 145],
    ])
    expect(cornerDescents(run({ corner: "front-right" }))).toEqual([
      [65, 115],
      [35, 85],
    ])
  })
})

describe("cornerHazards", () => {
  test("a run started well inside, coming down well clear, is safe", () => {
    expect(cornerHazards(run(), stock, [], travel)).toEqual([])
  })

  test("a start near the side could miss the top", () => {
    const near = run({ start: [20 + PLACEMENT_MARGIN - 1, 115] })
    expect(cornerHazards(near, stock, [], travel).map((h) => h.kind)).toEqual([
      "start-off-stock",
    ])
  })

  test("distances too short bring the probe down on the stock's edge", () => {
    // 15 mm in, 10 mm out: it comes down 5 mm inside the side (28/11 alarm).
    const short = cornerHazards(run({ distance: [10, 30] }), stock, [], travel)
    expect(short).toEqual([{ kind: "lands-on-stock", at: [25, 115, 3] }])
    const edge = run({ distance: [15 + 1 + PLACEMENT_MARGIN - 0.5, 30] })
    expect(cornerHazards(edge, stock, [], travel).map((h) => h.kind)).toEqual([
      "lands-on-stock",
    ])
    const clear = run({ distance: [15 + 1 + PLACEMENT_MARGIN + 0.5, 30] })
    expect(cornerHazards(clear, stock, [], travel)).toEqual([])
  })

  test("a descent over another piece taller than where it comes down hits it", () => {
    const brass: Solid = {
      name: "Brass",
      min: [-10, 100, 0],
      max: [8, 130, 3.5],
    }
    expect(cornerHazards(run(), stock, [brass], travel)).toEqual([
      { kind: "lands-on", at: [5, 115, 3], name: "Brass" },
    ])
    const low: Solid = { ...brass, max: [8, 130, 3] }
    expect(cornerHazards(run(), stock, [low], travel)).toEqual([])
    const beside: Solid = { ...brass, min: [7, 100, 0], max: [8, 130, 3.5] }
    expect(cornerHazards(run(), stock, [beside], travel)).toEqual([])
  })

  test("a descent beyond the machine's travel is out of it", () => {
    const back = run({ distance: [30, 90] })
    expect(cornerHazards(back, stock, [], travel)).toEqual([
      { kind: "out-of-travel", at: [35, 205, 3] },
    ])
    const left = run({ distance: [48, 30] })
    expect(cornerHazards(left, stock, [], travel)).toEqual([
      { kind: "out-of-travel", at: [-13, 115, 3] },
    ])
  })
})
