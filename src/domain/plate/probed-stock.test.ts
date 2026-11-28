import { describe, expect, test } from "vitest"
import type { Stock } from "@/domain/stock/stock"
import { createPlateSetup } from "./plate"
import type { PlateSetup } from "./plate"
import { withProbedStock } from "./probed-stock"

const stock: Stock = {
  id: "stock",
  name: "Aluminium",
  material: "aluminium",
  width: 150,
  depth: 100,
  height: 4,
  color: "#888888",
}

/** Stock 150 × 100 × 4 with its minimum corner at X 3.7 Y 0, on the MDF bed, the design on its top. */
const setup = (): PlateSetup => ({
  ...createPlateSetup({ stock, stockSource: "assigned" }),
  stockAnchor: [3.7, 0, 0],
  stockRelativeTo: null,
  workOrigin: [3.7, 0, 4],
  workOriginAnchor: null,
})

const placed = (result: ReturnType<typeof withProbedStock>) => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe("withProbedStock", () => {
  test("the back-left corner found puts the stock's front-left corner one depth in front", () => {
    const after = placed(withProbedStock(setup(), "back-left", [0, 100], 5))
    expect(after.stockAnchor).toEqual([0, 0, 0])
    expect(after.stock?.height).toBe(5)
  })

  test("a front-right corner puts the stock one width to its left", () => {
    const after = placed(
      withProbedStock(setup(), "front-right", [160, 20], null)
    )
    expect(after.stockAnchor).toEqual([10, 20, 0])
  })

  test("the design moves with the stock and stays on its top", () => {
    const after = placed(withProbedStock(setup(), "front-left", [1, 2], 5))
    expect(after.workOrigin).toEqual([1, 2, 5])
  })

  test("without a thickness, or one at or under what it rests on, the stock keeps its height", () => {
    expect(
      placed(withProbedStock(setup(), "front-left", [1, 2], null)).stock?.height
    ).toBe(4)
    expect(
      placed(withProbedStock(setup(), "front-left", [1, 2], 0)).stock?.height
    ).toBe(4)
    expect(
      placed(withProbedStock(setup(), "front-left", [1, 2], -1)).stockAnchor
    ).toEqual([1, 2, 0])
  })

  test("a plate without stock has nothing to place", () => {
    const empty = { ...setup(), stock: null }
    expect(withProbedStock(empty, "front-left", [1, 2], 5).ok).toBe(false)
  })
})
