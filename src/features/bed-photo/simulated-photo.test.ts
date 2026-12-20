import { describe, expect, test } from "vitest"
import {
  bedMosaic,
  bedToPhoto,
  mapPoint,
  photoToBed,
} from "@/domain/fixtures/bed-photo"
import type {
  BedPhoto,
  PhotoPixels,
  PlanePoint,
} from "@/domain/fixtures/bed-photo"
import { bedObjects, stockPlace } from "@/domain/fixtures/bed-objects"
import { standsUnder } from "@/domain/fixtures/solids"
import type { Solid } from "@/domain/fixtures/solids"
import { MakeraZ1 } from "@/domain/fixtures/makera-z1/makera-z1"
import { simulatedLens, simulatedPhoto } from "./simulated-photo"
import type { PhotoScene } from "./simulated-photo"

const kit = new MakeraZ1()
const camera = simulatedLens(kit.camera)
const stock: NonNullable<PhotoScene["stock"]> = {
  min: [20, 60, 0],
  max: [80, 100, 10],
}
const fixture: Solid = {
  name: "clamp",
  min: [20, 125, 0],
  max: [85, 145, 5],
} as const
const scene: PhotoScene = { stock, solids: [fixture] }

function pixel(picture: PhotoPixels, x: number, y: number) {
  const offset = (Math.floor(y) * picture.width + Math.floor(x)) * 4
  return Array.from(picture.data.subarray(offset, offset + 4))
}

function colourAt(
  picture: PhotoPixels,
  spindleY: number,
  point: PlanePoint,
  height: number
) {
  const at = mapPoint(
    bedToPhoto(camera, { ...picture, spindleY }, height),
    point
  )!
  return pixel(picture, at[0], at[1])
}

describe("the simulator's bed photos", () => {
  test("keep the physical lens geometry and use a flat, independent calibration", () => {
    expect(camera).toEqual({
      ...kit.camera,
      shade: { shading: [0, 0, 0, 0, 0], wall: 0.04, level: [] },
    })
    expect(kit.camera.shade?.shading).not.toEqual(camera.shade?.shading)
  })

  test("show the stock and a separate fixture at their own heights, as the bed slides", () => {
    const first = simulatedPhoto(camera, scene, 103)
    const second = simulatedPhoto(camera, scene, 133)
    expect(first.width).toBe(640)
    expect(first.height).toBe(480)
    expect(first.data).toHaveLength(640 * 480 * 4)
    for (const [image, y] of [
      [first, 103],
      [second, 133],
    ] as const) {
      expect(colourAt(image, y, [50, 90], 10)).toEqual([220, 150, 40, 255])
      expect(colourAt(image, y, [50, 135], 5)).toEqual([200, 200, 200, 255])
      expect(colourAt(image, y, [90, 110], 0)).toEqual([90, 90, 90, 255])
      expect(pixel(image, 0, 0)).toEqual([90, 90, 90, 255])
    }
    expect(
      first.data.some((value, index) => value !== second.data[index])
    ).toBe(true)
  })

  test("photographs an empty bed without inventing stock", () => {
    const image = simulatedPhoto(camera, { stock: null, solids: [] }, 103)
    expect(pixel(image, 320, 240)).toEqual([90, 90, 90, 255])
    expect(pixel(image, 639, 479)).toEqual([90, 90, 90, 255])
  })

  test("reserves the back wall and paints to the last row, not past the frame", () => {
    const solid: Solid = {
      name: "large plate",
      min: [-10000, -10000, 0],
      max: [10000, 10000, 0],
    }
    const image = simulatedPhoto(camera, { stock: null, solids: [solid] }, 103)
    expect(pixel(image, 320, 18)).toEqual([90, 90, 90, 255])
    expect(pixel(image, 320, 19)).toEqual([200, 200, 200, 255])
    expect(pixel(image, 639, 479)).toEqual([200, 200, 200, 255])
  })

  test("samples the pixel centre at the edges of a projected stock top", () => {
    const image = simulatedPhoto(camera, { stock, solids: [] }, 103)
    const matrix = photoToBed(camera, { ...image, spindleY: 103 }, stock.max[2])
    const centre = mapPoint(
      bedToPhoto(camera, { ...image, spindleY: 103 }, stock.max[2]),
      [50, 80]
    )!
    // Trace a horizontal and a vertical slice through the projection. Every pixel
    // must correspond to the centre of its ray, especially at the silhouette.
    const check = (column: number, row: number) => {
      const point = mapPoint(matrix, [column + 0.5, row + 0.5])!
      expect(pixel(image, column, row)).toEqual(
        standsUnder(stock, point) ? [220, 150, 40, 255] : [90, 90, 90, 255]
      )
    }
    for (let column = 0; column < image.width; column++)
      check(column, Math.floor(centre[1]))
    for (let row = 19; row < image.height; row++)
      check(Math.floor(centre[0]), row)
  })

  test("higher fixture tops cover the material, while lower tops stay behind it", () => {
    const solid: Solid = {
      name: "overlap",
      min: [30, 70, 0],
      max: [70, 95, 15],
    }
    const upper = simulatedPhoto(camera, { stock, solids: [solid] }, 103)
    expect(colourAt(upper, 103, [50, 85], 15)).toEqual([200, 200, 200, 255])
    const lower = simulatedPhoto(
      camera,
      { stock, solids: [{ ...solid, max: [70, 95, 2] }] },
      103
    )
    expect(colourAt(lower, 103, [50, 85], 10)).toEqual([220, 150, 40, 255])
  })

  test("the normal mosaic and detector recover the position of a raised stock block", () => {
    const photos: BedPhoto[] = kit.camera.stops!.map((spindleY) => ({
      width: 640,
      height: 480,
      spindleY,
    }))
    const pictures = photos.map(({ spindleY }) =>
      simulatedPhoto(camera, scene, spindleY)
    )
    const area = { min: [-15, -15], max: [191, 191] } as const
    const mosaic = bedMosaic(camera, photos, area, 0.5)
    const view = { mosaic, area, cell: 0.5 }
    const objects = bedObjects(camera, photos, pictures, view, [
      { length: 65, width: 20 },
    ])
    const place = stockPlace(camera, photos, view, objects, {
      width: 60,
      depth: 40,
      height: 10,
    })
    expect(place).not.toBeNull()
    expect(place![0]).toBeCloseTo(20, -1)
    expect(place![1]).toBeCloseTo(60, -1)
    expect(objects.some((object) => object.kind === "fixture")).toBe(true)
  }, 20000)
})
