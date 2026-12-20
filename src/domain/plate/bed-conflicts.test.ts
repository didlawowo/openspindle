import { describe, expect, test, vi } from "vitest"
import type { Stock } from "@/domain/stock/stock"
import {
  stockBox,
  stockShape,
  stocksTouch,
  touchingStocks,
} from "./bed-conflicts"
import type { BedPlate } from "./bed-conflicts"

/** A plate whose stock sits with its minimum corner at `at`, 100 × 100 × 10. */
function plate(
  id: string,
  name: string,
  at: [number, number, number],
  stock: Stock | null = {
    id: "stock",
    name: "Aluminium",
    material: "aluminium",
    width: 100,
    depth: 100,
    height: 10,
    color: "#888888",
  }
): BedPlate {
  return { id, name, setup: { stock, stockAnchor: at } }
}

describe("stockBox", () => {
  test("a stock fills the box from its anchor by its own size", () => {
    expect(stockBox(plate("a", "A", [10, 20, 30]))).toEqual({
      min: [10, 20, 30],
      max: [110, 120, 40],
    })
  })

  test("a plate without stock has no box", () => {
    expect(stockBox(plate("a", "A", [0, 0, 0], null))).toBeNull()
  })
})

describe("stocksTouch", () => {
  const box = (
    min: [number, number, number],
    max: [number, number, number]
  ) => ({
    min,
    max,
  })
  const one = box([0, 0, 0], [100, 100, 10])

  test("a gap on one axis keeps them apart", () => {
    expect(stocksTouch(one, box([101, 0, 0], [200, 100, 10]))).toBe(false)
  })

  test("sharing a face is touching: a gap of nothing counts", () => {
    expect(stocksTouch(one, box([100, 0, 0], [200, 100, 10]))).toBe(true)
  })

  test("overlapping boxes touch", () => {
    expect(stocksTouch(one, box([50, 50, 5], [150, 150, 15]))).toBe(true)
  })

  test("one above the other without meeting does not touch", () => {
    expect(stocksTouch(one, box([0, 0, 10.5], [100, 100, 20]))).toBe(false)
  })
})

describe("touchingStocks", () => {
  test("plates clear of each other name nothing", () => {
    const plates = [plate("a", "A", [0, 0, 0]), plate("b", "B", [200, 0, 0])]
    expect(touchingStocks(plates[0], plates)).toEqual([])
  })

  test("the plate whose stock touches is named as the Plates list names it", () => {
    const plates = [plate("a", "", [0, 0, 0]), plate("b", "", [100, 0, 0])]
    expect(touchingStocks(plates[0], plates)).toEqual(["Plate 2"])
    expect(touchingStocks(plates[1], plates)).toEqual(["Plate 1"])
  })

  test("a named plate keeps its name", () => {
    const plates = [
      plate("a", "Left", [0, 0, 0]),
      plate("b", "Right", [90, 0, 0]),
    ]
    expect(touchingStocks(plates[0], plates)).toEqual(["Right"])
  })

  test("every plate touching is named, and a plate is never its own neighbour", () => {
    const plates = [
      plate("a", "Middle", [100, 0, 0]),
      plate("b", "Before", [0, 0, 0]),
      plate("c", "After", [200, 0, 0]),
    ]
    expect(touchingStocks(plates[0], plates)).toEqual(["Before", "After"])
  })

  test("a plate without stock touches nothing", () => {
    const plates = [
      plate("a", "A", [0, 0, 0], null),
      plate("b", "B", [0, 0, 0]),
    ]
    expect(touchingStocks(plates[0], plates)).toEqual([])
  })
})

test("a plate in a notch is clear but touching its edge is a conflict", () => {
  const shaped: Stock = {
    id: "l",
    name: "L",
    material: "Metal",
    width: 150,
    depth: 100,
    height: 5,
    color: "#888888",
    cutouts: [{ x: 30, y: 20, width: 120, depth: 80 }],
  }
  const brass: Stock = {
    ...shaped,
    id: "brass",
    width: 100,
    depth: 100,
    height: 3,
    cutouts: undefined,
  }
  const aluminium = plate("a", "L", [0, 0, 0], shaped)
  const clear = plate("b", "Brass", [40, 30, 0], brass)
  const touching = plate("b", "Brass", [30, 30, 0], brass)
  expect(stockBox(aluminium)).toEqual({
    min: [0, 0, 0],
    max: [150, 100, 5],
  })
  expect(touchingStocks(aluminium, [aluminium, clear])).toEqual([])
  expect(touchingStocks(clear, [aluminium, clear])).toEqual([])
  expect(touchingStocks(aluminium, [aluminium, touching])).toEqual(["Brass"])
  expect(touchingStocks(touching, [aluminium, touching])).toEqual(["L"])
})

test("cut stock translates every cell, including the bottom and top", () => {
  const size = { width: 25, depth: 12, height: 4 }
  const box = { min: [-7, 9, 2], max: [18, 21, 6] }
  expect(stockShape({ ...size, cutouts: [] }, [-7, 9, 2])).toEqual(box)
  const shape = stockShape(
    {
      ...size,
      cutouts: [{ x: 5, y: 8, width: 20, depth: 4 }],
    },
    [-7, 9, 2]
  )
  expect(shape).toEqual({
    ...box,
    parts: [
      { min: [-7, 9, 2], max: [-2, 17, 6] },
      { min: [-7, 17, 2], max: [-2, 21, 6] },
      { min: [-2, 9, 2], max: [18, 17, 6] },
    ],
  })
  expect(stocksTouch(shape, stockShape(size, [0, 10, 6]))).toBe(true)
  expect(stocksTouch(shape, stockShape(size, [0, 10, 6.01]))).toBe(false)
})

test("separate bounding boxes need no pairwise cell comparisons", () => {
  const box = stockShape({ width: 10, depth: 10, height: 5 }, [0, 0, 0])
  const other = stockShape({ width: 10, depth: 10, height: 5 }, [11, 0, 0])
  const parts = vi.fn(() => [box])
  expect(
    stocksTouch(
      {
        ...box,
        get parts() {
          return parts()
        },
      },
      other
    )
  ).toBe(false)
  expect(parts).not.toHaveBeenCalled()
})
