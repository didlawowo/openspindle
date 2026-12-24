import { describe, expect, test } from "vitest"
import type { BedObject, BedView } from "../fixtures/bed-objects"
import type { BedFindings } from "../fixtures/bed-pieces"
import type { MachineCamera } from "../fixtures/fixture-kit"
import type { Stock } from "../stock/stock"
import { photoPlace } from "./photo-plates"
import { createPlate, createPlateSetup } from "./plate"
import type { Plate } from "./plate"

const stock60x40: Stock = {
  id: "stock-60x40",
  name: "Aluminium",
  material: "aluminium",
  width: 60,
  depth: 40,
  height: 10,
  color: "#888888",
}

const stock20x20: Stock = {
  ...stock60x40,
  id: "stock-20x20",
  width: 20,
  depth: 20,
}

const area = { min: [0, 0], max: [100, 100] } as const
const columns = 100
const rows = 100
const cell = 1

const mosaic = {
  columns,
  rows,
  photo: new Int16Array(columns * rows).fill(-1),
  pixel: new Float32Array(columns * rows * 2),
}

const cells: number[] = []
for (let column = 20; column < 80; column += 1) {
  for (let row = 50; row < 90; row += 1) {
    cells.push(row * columns + column)
  }
}

const stockObject: BedObject = {
  kind: "stock",
  cells: Uint32Array.from(cells),
}

const camera: MachineCamera = {
  position: [-60, 0, 90],
  target: [50, 0, 0],
  fov: 45,
  aspect: 4 / 3,
}

const view: BedView = { mosaic, area, cell }

const found: BedFindings = {
  camera,
  photos: [],
  view,
  objects: [stockObject],
  openings: [],
  clamps: [],
}

function plateWithStock(stock: Stock, at: [number, number, number]): Plate {
  return createPlate({
    ...createPlateSetup({ stock, stockSource: "assigned" }),
    stockAnchor: at,
  })
}

function emptyPlate(at: [number, number, number]): Plate {
  return createPlate({
    ...createPlateSetup({ stock: null, stockSource: "unspecified" }),
    stockAnchor: at,
  })
}

describe("photoPlace", () => {
  test("has no place for a plate without material", () => {
    expect(photoPlace(emptyPlate([0, 0, 0]).setup, found)).toBeNull()
  })

  test("is where the bed photo shows a piece of the stock's size", () => {
    const place = photoPlace(plateWithStock(stock60x40, [0, 0, 0]).setup, found)
    expect(Math.abs(place![0] - 20)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(place![1] - 10)).toBeLessThanOrEqual(1.5)
  })

  test("is null when the stock size does not match the photo", () => {
    const { setup } = plateWithStock(stock20x20, [0, 0, 0])
    expect(photoPlace(setup, found)).toBeNull()
  })
})
