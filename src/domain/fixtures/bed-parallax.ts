import { bedToPhoto, mapPoint } from "./bed-photo"
import type { BedPhoto, PhotoPixels } from "./bed-photo"
import type { MachineCamera } from "./fixture-kit"

type XY = [number, number]

/** Track the same horizontal edge in independent images, before mosaicking.
 * A bed-plane projection of a raised feature shifts by -baseline*z/(H-z).
 * Only an optical hypothesis for the virtual planner, never a measured Z. */
export function parallax(
  camera: MachineCamera,
  photos: readonly BedPhoto[],
  pictures: readonly PhotoPixels[]
) {
  const frames = photos.map((p, i) => ({
    matrix: bedToPhoto(camera, p),
    stop: p.spindleY,
    image: pictures[i],
  }))
  function estimate(
    box: { min: XY; max: XY },
    colour: number[]
  ): XY | undefined {
    if (frames.length < 2 || frames.length !== pictures.length) return
    const heights: number[] = []
    for (const sign of [1, -1]) {
      const edge = sign === 1 ? box.min[1] : box.max[1]
      const levels: number[] = []
      for (let k = 1; k <= 11; k++) {
        const x = box.min[0] + ((box.max[0] - box.min[0]) * k) / 12
        const views = frames
          .flatMap(({ matrix, stop, image }) => {
            const row: (boolean | null)[] = []
            for (let i = -40; i <= 40; i++) {
              const p = mapPoint(matrix, [x, edge + (sign * i) / 4])
              if (
                !p ||
                p[0] < 1 ||
                p[1] < 1 ||
                p[0] >= image.width - 1 ||
                p[1] >= image.height - 1
              ) {
                row.push(null)
                continue
              }
              const offset =
                (Math.floor(p[1]) * image.width + Math.floor(p[0])) * 4
              row.push(
                colour.every(
                  (v, c) => Math.abs(image.data[offset + c] - v) <= 48
                )
              )
            }
            // Require a single step with stable material on the inner side.
            const steps = []
            for (let j = 6; j <= row.length - 6; j++) {
              if (
                row[j] === true &&
                row[j - 1] === false &&
                row.slice(j - 6, j).every((v) => v === false) &&
                row.slice(j, j + 6).every((v) => v === true)
              )
                steps.push(edge + (sign * (j - 40.5)) / 4)
            }
            return steps.length === 1 ? [{ stop, y: steps[0] }] : []
          })
          .sort((a, b) => a.stop - b.stop)
        if (views.length < 2) continue
        const a = views[0],
          b = views[views.length - 1]
        const baseline = b.stop - a.stop
        const shift = a.y - b.y
        if (baseline < 40 || shift <= 0) continue
        if (
          views.some(
            (v) =>
              Math.abs(v.y - a.y + (shift * (v.stop - a.stop)) / baseline) >
              0.75
          )
        )
          continue
        levels.push((camera.position[2] * shift) / (baseline + shift))
      }
      if (levels.length < 5) return
      levels.sort((a, b) => a - b)
      const median = levels[Math.floor(levels.length / 2)]
      if (levels.some((z) => Math.abs(z - median) > 1)) return
      heights.push(median)
    }
    if (Math.abs(heights[0] - heights[1]) > 1) return
    // Include disparity quantisation and variation between opposite edges.
    return [
      Math.floor(Math.min(...heights) * 2) / 2 - 1.5,
      Math.ceil(Math.max(...heights) * 2) / 2 + 1.5,
    ]
  }
  return estimate
}
