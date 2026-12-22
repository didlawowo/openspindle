import { explore } from "./exploration.ts"
import type { BedDiscovery } from "../../../src/platform/contract/probe-review.ts"
import { refine, corrected } from "./refine.ts"
import { profile } from "./scenes.ts"
import { bench, field } from "./bench.ts"
import type { Sample, SceneId } from "./bench.ts"
import type { Fault } from "./contact.ts"
import { detect } from "./reconstruct.ts"
import type { Grid } from "./reconstruct.ts"

export function session(scene: SceneId, fault?: Fault) {
  const read = bench(scene, fault)
  let remaining = 10000
  let stopped: string | undefined
  const point = (x: number, y: number) => {
    if (stopped) throw new Error(stopped)
    if (
      ![x, y].every(
        (n) => Number.isFinite(n) && n >= field.min && n <= field.max
      )
    )
      throw new Error("Outside scan field")
    if (!remaining) throw new Error("Session limit reached")
    remaining--
    const sample = read(x, y)
    if (sample.kind === "fault") stopped = sample.reason
    return sample
  }
  function scan(grid: Grid) {
    const { left, front, columns, rows, pitch } = grid
    if (
      ![columns, rows].every((n) => Number.isInteger(n) && n > 0) ||
      ![2.5, 5].includes(pitch) ||
      ![left, front].every(
        (n) => Number.isFinite(n) && n >= field.min && Number.isInteger(n * 2)
      ) ||
      left + columns * pitch > field.max ||
      front + rows * pitch > field.max ||
      rows * columns > remaining
    )
      throw new Error("Invalid grid or insufficient session budget")
    const samples: Sample[] = []
    for (let row = 0; row < rows; row++) {
      for (let i = 0; i < columns; i++) {
        const col = row % 2 ? columns - i - 1 : i
        const sample = point(
          left + (col + 0.5) * pitch,
          front + (row + 0.5) * pitch
        )
        samples.push(sample)
        if (sample.kind === "fault")
          return {
            summary: { status: "stopped", reason: sample.reason, remaining },
            samples,
          }
      }
    }
    const ordered = [...samples].sort((a, b) => a.y - b.y || a.x - b.x)

    const edges = refine(
      grid,
      ordered,
      profile.radius,
      (x, y) => {
        const result = point(x, y)
        samples.push(result)
        return result
      },
      Math.min(remaining, 540)
    )
    if (stopped)
      return {
        summary: { status: "stopped", reason: stopped, remaining },
        samples,
      }
    // Grid centres near a fitted edge may have grazed the ball or missed
    // a corner. Re-measure the corrected cell centres before meshing.
    const shifted = ordered
      .map(({ x, y }, i) => {
        const centre = (axis: number, c: number) =>
          (corrected(edges, axis, c - pitch / 2) +
            corrected(edges, axis, c + pitch / 2)) /
          2
        return { i, x: centre(0, x), y: centre(1, y) }
      })
      .filter(
        ({ i, x, y }) =>
          ordered[i].kind === "contact" &&
          (ordered[i].x !== x || ordered[i].y !== y)
      )
    if (shifted.length > remaining) edges.clear()
    else
      for (const { i, x, y } of shifted) {
        const result = point(x, y)
        samples.push(result)
        if (result.kind === "fault")
          return {
            summary: { status: "stopped", reason: result.reason, remaining },
            samples,
          }
        // Preserve raster indices for adjacency and edge lookup. Evidence
        // retains the actual sampled coordinates and unmodified trigger.
        ordered[i] = { ...result, x: ordered[i].x, y: ordered[i].y }
      }
    const { glb, ...detection } = detect(grid, ordered, edges)
    const summary = {
      refinements: samples.length - ordered.length,
      fittedEdges: Object.fromEntries(edges),
      status: "complete",
      remaining,
      grid,
      excluded: samples.filter((s) => s.kind === "excluded").length,
      contacts: samples.filter((s) => s.kind === "contact").length,
      ...detection,
    }
    return {
      summary,
      samples,
      glb,
    }
  }
  function capture(d: BedDiscovery) {
    if (stopped || remaining !== 10000)
      throw Error("Fresh simulator session required")
    const result = explore(d, point)
    if ("reason" in result) stopped = result.reason
    return result
  }
  return { point, scan, capture, status: () => ({ remaining, stopped }) }
}
