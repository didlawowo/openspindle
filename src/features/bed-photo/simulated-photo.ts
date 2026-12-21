import { mapPoint, photoToBed } from "@/domain/fixtures/bed-photo"
import type {
  BedPhoto,
  PhotoPixels,
  PlanePoint,
} from "@/domain/fixtures/bed-photo"
import type { MachineCamera } from "@/domain/fixtures/fixture-kit"
import { holds, standsUnder } from "@/domain/fixtures/solids"
import type { FirmwareSetup } from "@/domain/firmware/firmware-model"

/** The same bed geometry as the firmware preview, before any move is sent. */
type Box = NonNullable<FirmwareSetup["stock"]>
export type PhotoScene = Pick<FirmwareSetup, "stock" | "solids"> & {
  blanks?: readonly (Box & { openings: readonly Box[] })[]
}

/**
 * The simulated lens has the kit's geometry, but even lighting: its empty bed and back wall
 * are the same neutral grey. Real camera shading is never used for synthetic pixels.
 */
export function simulatedLens(camera: MachineCamera): MachineCamera {
  return {
    ...camera,
    shade: { shading: [0, 0, 0, 0, 0], wall: 0.04, level: [] },
  }
}

const BED = [90, 90, 90, 255] as const
const STOCK = [220, 150, 40, 255] as const
const FIXTURE = [200, 200, 200, 255] as const

/**
 * A simplified picture of the simulator's plate at the reported camera stop. Project the top
 * of each solid, at its own height, through the same lens as the real photo. Stock is coloured
 * and fixtures are neutral, so their outlines can be read by the normal photo detector.
 */
export function simulatedPhoto(
  camera: MachineCamera,
  scene: PhotoScene,
  spindleY: number
): PhotoPixels {
  const width = 640
  const height = Math.round(width / camera.aspect)
  const photo: BedPhoto = { width, height, spindleY }
  const data = Uint8ClampedArray.from(
    { length: width * height * 4 },
    (_, at) => BED[at % 4]
  )

  const layers: {
    height: number
    covers: (point: PlanePoint) => boolean
    colour: readonly number[]
  }[] = scene.solids.map((solid) => ({
    height: solid.max[2],
    covers: (point) => holds(solid, point),
    colour: FIXTURE,
  }))
  for (const blank of scene.blanks ?? []) {
    layers.push({
      height: blank.max[2],
      covers: (p) =>
        standsUnder(blank, p) && !blank.openings.some((o) => standsUnder(o, p)),
      colour: STOCK,
    })
    for (const o of blank.openings)
      if (o.min[2] > 0)
        layers.push({
          height: o.min[2],
          covers: (p) => standsUnder(o, p),
          colour: [127, 82, 20, 255],
        })
  }
  const { stock } = scene
  if (stock)
    layers.push({
      height: stock.max[2],
      covers: (point) => standsUnder(stock, point),
      colour: STOCK,
    })
  // Higher tops hide lower ones, not the other way round.
  layers.sort((a, b) => a.height - b.height)
  const wall = Math.round(height * 0.04)
  const rows = Array.from({ length: height - wall }, (_, row) => row + wall)
  const columns = Array.from({ length: width }, (_, column) => column)
  for (const layer of layers) {
    const matrix = photoToBed(camera, photo, layer.height)
    for (const row of rows) {
      for (const column of columns) {
        const point = mapPoint(matrix, [column + 0.5, row + 0.5])
        if (point && layer.covers(point))
          data.set(layer.colour, (row * width + column) * 4)
      }
    }
  }
  return { width, height, data }
}
