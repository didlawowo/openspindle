import { describe, expect, test } from "vitest"
import { kitForPlate } from "./catalog"
import { fixtureInstance } from "./definitions"
import { fixtureSolids, holds } from "./solids"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"

const clamp = (turn: number) => {
  const plate = createPlate(
    createPlateSetup({ stock: null, stockSource: "unspecified" })
  )
  const definition = kitForPlate(plate)
    .definitions()
    .find(({ name }) => /top clamp/i.test(name))!
  const instance = fixtureInstance(definition)
  const [bar] = fixtureSolids([
    { ...instance, position: [60, 160, 0], rotation: [0, 0, turn] },
  ])
  return bar
}

describe("holds", () => {
  test("a turned clamp stands only under its bars, not the whole box around them", () => {
    const corner = (bar: ReturnType<typeof clamp>): [number, number] => [
      bar.min[0] + 0.5,
      bar.min[1] + 0.5,
    ]
    const center = (bar: ReturnType<typeof clamp>): [number, number] => [
      (bar.min[0] + bar.max[0]) / 2,
      (bar.min[1] + bar.max[1]) / 2,
    ]
    expect(holds(clamp(0), corner(clamp(0)))).toBe(true)
    expect(holds(clamp(0), [clamp(0).min[0], clamp(0).min[1]])).toBe(true)
    expect(holds(clamp(0), [clamp(0).min[0] - 0.1, clamp(0).min[1]])).toBe(
      false
    )
    expect(holds(clamp(45), corner(clamp(45)))).toBe(false)
    expect(holds(clamp(45), center(clamp(45)))).toBe(true)
  })
})
