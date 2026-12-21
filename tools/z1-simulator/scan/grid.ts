import type { ProbeGrid } from "../../../src/platform/contract/probe-review.ts"
import type { Reading } from "./reconstruct.ts"
import { detect } from "./reconstruct.ts"

/** Operator attests that the first probe hit the support. Coordinates in
 * the report are offsets, often with descending rows. Never infer zero
 * from the lowest feature in an arbitrary crop. */
export function detectGrid({ run, source, grid: g }: ProbeGrid) {
  const { columns, rows, width, depth, xCoordinates, yCoordinates } = g
  const pitch = width / (columns - 1)
  if (![2.5, 5].includes(pitch) || depth !== (rows - 1) * pitch)
    throw Error("Unsupported spacing")
  const order = (axis: number[]) => {
    const indices = axis.map((_, i) => i).sort((a, b) => axis[a] - axis[b])
    if (indices.some((i, n) => Math.abs(axis[i] - n * pitch) > 0.001))
      throw Error("Irregular grid")
    return indices
  }
  const xs = order(xCoordinates),
    ys = order(yCoordinates)
  const origin = g.heights[ys[0]][xs[0]]
  if (origin === null) throw Error("No reference")
  const samples: Reading[] = []
  // Group small measurement variation around a level without allowing
  // a chain of near neighbours to flatten a whole ramp.
  const values = g.heights
    .flat()
    .map((n) => {
      if (n === null || n - origin < -0.05 || n - origin > 100)
        throw Error("Unreliable reference")
      return n
    })
    .sort((a, b) => a - b)
  const levels = new Map<number, number>()
  for (let i = 0; i < values.length;) {
    const start = i
    while (i < values.length && values[i] - values[start] <= 0.05) i++
    const level = values[Math.floor((start + i) / 2)] - origin
    for (const value of values.slice(start, i))
      levels.set(
        value,
        value - origin <= 0.05 ? 0 : Math.round(level * 1000) / 1000
      )
  }
  for (const [j, row] of ys.entries())
    for (const [i, col] of xs.entries()) {
      const x = i * pitch,
        y = j * pitch
      const z = g.heights[row][col]
      if (z === null) throw Error("Incomplete grid")
      const height = levels.get(z)
      if (height === undefined) throw Error("Missing level")
      samples.push({ kind: "contact", x, y, height })
    }
  const grid = { columns, rows, pitch, left: -pitch / 2, front: -pitch / 2 }
  return {
    run,
    source,
    frame: "support relative to first sample",
    machineStartXY: g.start,
    pitch,
    ...detect(grid, samples, new Map(), source),
  }
}
