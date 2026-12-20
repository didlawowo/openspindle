import { describe, expect, test } from "vitest"
import { StockSchema } from "./stock"
import type { Stock } from "./stock"
import { stockFootprint } from "./footprint"

const stock: Stock = {
  id: "aluminium",
  name: "Aluminium",
  material: "Metal",
  width: 150,
  depth: 100,
  height: 5,
  color: "#888888",
}
const cut = { x: 30, y: 20, width: 120, depth: 80 }

describe("stock cut-outs", () => {
  test("old stock is unchanged, with the original footprint", () => {
    expect(StockSchema.parse(stock)).toEqual(stock)
    expect(stockFootprint(stock)).toEqual([
      { x: 0, y: 0, width: 150, depth: 100 },
    ])
  })

  test("a corner cut leaves an L, without filling the missing corner", () => {
    const shaped = { ...stock, cutouts: [cut] }
    expect(StockSchema.parse(shaped)).toEqual(shaped)
    expect(stockFootprint(shaped)).toEqual([
      { x: 0, y: 0, width: 30, depth: 20 },
      { x: 0, y: 20, width: 30, depth: 80 },
      { x: 30, y: 0, width: 120, depth: 20 },
    ])
  })

  test.each([
    { ...cut, x: -1 },
    { ...cut, y: -1 },
    { ...cut, width: 0 },
    { ...cut, depth: 0 },
    { ...cut, width: 121 },
    { ...cut, depth: 81 },
  ])("rejects an invalid cut %j", (cutout) => {
    expect(StockSchema.safeParse({ ...stock, cutouts: [cutout] }).success).toBe(
      false
    )
  })

  test("rejects the union of cuts covering the stock, including overlap", () => {
    const cutouts = [
      { x: 0, y: 0, width: 80, depth: 100 },
      { x: 70, y: 0, width: 80, depth: 100 },
    ]
    const result = StockSchema.safeParse({ ...stock, cutouts })
    expect(result.success).toBe(false)
    if (!result.success)
      expect(result.error.issues[0].message).toContain("leave some material")
  })

  test("overlapping holes are subtracted only once", () => {
    const cutouts = [
      { x: 10, y: 10, width: 20, depth: 20 },
      { x: 20, y: 20, width: 20, depth: 20 },
    ]
    const shaped = StockSchema.parse({ ...stock, cutouts })
    const area = stockFootprint(shaped).reduce(
      (sum, cell) => sum + cell.width * cell.depth,
      0
    )
    expect(area).toBe(14300)
  })
})

describe("stock validation feedback", () => {
  test.each([
    ["x", -1, "Cut-out X must not be negative."],
    ["y", -1, "Cut-out Y must not be negative."],
    ["width", 0, "Cut-out width must be greater than 0 mm."],
    ["depth", 0, "Cut-out depth must be greater than 0 mm."],
  ] as const)(
    "identifies the invalid %s in the second cut",
    (key, value, message) => {
      const result = StockSchema.safeParse({
        ...stock,
        cutouts: [cut, { ...cut, [key]: value }],
      })
      expect(result.error?.issues[0]).toMatchObject({
        path: ["cutouts", 1, key],
        message,
      })
    }
  )

  test("reports the first out-of-bounds cut before checking the union", () => {
    const cutouts = [cut, { ...cut, x: 31 }, { ...cut, y: 21 }]
    expect(StockSchema.safeParse({ ...stock, cutouts }).error?.issues).toEqual([
      {
        code: "custom",
        path: ["cutouts", 1],
        message: "The cut-out must stay inside the stock.",
      },
    ])
  })

  test("validates the 32nd cut and stops before processing an oversized list", () => {
    const full = { x: 0, y: 0, width: stock.width, depth: stock.depth }
    const cuts = Array.from({ length: 31 }, () => cut)
    const validate = (...extra: (typeof cut)[]) =>
      StockSchema.safeParse({ ...stock, cutouts: [...cuts, ...extra] })
    expect(validate(cut).success).toBe(true)
    expect(validate(full).error?.issues).toEqual([
      {
        code: "custom",
        path: ["cutouts"],
        message: "The cut-outs must leave some material.",
      },
    ])
    expect(validate(cut, full).error?.issues).toEqual([
      expect.objectContaining({
        code: "too_big",
        maximum: 32,
        path: ["cutouts"],
      }),
    ])
  })

  test("names missing dimensions and empty stock names", () => {
    const result = StockSchema.safeParse({
      ...stock,
      name: " ",
      width: 0,
      depth: 0,
      height: 0,
    })
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter a stock name.",
      "Width must be greater than 0 mm.",
      "Depth must be greater than 0 mm.",
      "Height must be greater than 0 mm.",
    ])
  })

  test("colours are exactly three or six hexadecimal digits after #", () => {
    for (const color of ["#0Af", "#F0a1B9"])
      expect(StockSchema.safeParse({ ...stock, color }).success).toBe(true)
    for (const color of [
      "fff",
      "a#fff",
      "#abc!",
      "#ff",
      "#ffff",
      "#fffff",
      "#fffffff",
      "#ggg",
      "#fffzzz",
      "#___",
      "#   ",
    ])
      expect(StockSchema.safeParse({ ...stock, color }).success).toBe(false)
  })
})

test("stock identifiers and materials must contain more than whitespace", () => {
  for (const key of ["id", "material"]) {
    expect(StockSchema.safeParse({ ...stock, [key]: " " }).success).toBe(false)
  }
})
