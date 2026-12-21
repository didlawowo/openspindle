import { corrected } from "./refine.ts"
import type { Edges } from "./refine.ts"
import { writeGlbParts } from "../../../src/formats/models/glb.ts"
import type { GlbPart } from "../../../src/formats/models/glb.ts"
import type { Sample } from "./bench.ts"

export type Grid = {
  left: number
  front: number
  columns: number
  rows: number
  pitch: number
}
type Cell = Extract<Sample, { kind: "contact" }>
type Cluster = { cells: Cell[]; open: boolean }
function adjacent(i: number, { columns, rows }: Grid) {
  return [
    i % columns === 0 ? -1 : i - 1,
    i % columns === columns - 1 ? -1 : i + 1,
    i < columns ? -1 : i - columns,
    i >= columns * (rows - 1) ? -1 : i + columns,
  ]
}

/** Connected regions in measured samples. A support region touching a
 * refusal, unobserved cell or scan boundary never counts as a hole. */
export function reconstruct(grid: Grid, samples: Sample[]) {
  const visited = new Set<number>()
  const stocks: Cluster[] = [],
    openings: Cluster[] = []
  for (const [index, sample] of samples.entries()) {
    if (sample.kind !== "contact" || visited.has(index)) continue
    const raised = sample.height > 0
    const cluster: Cluster = { cells: [], open: false }
    const queue = [index]
    visited.add(index)
    for (const i of queue) {
      const p = samples[i]
      if (p.kind !== "contact") continue
      cluster.cells.push(p)
      for (const n of adjacent(i, grid)) {
        const next = samples.at(n)
        if (n < 0 || next?.kind !== "contact") {
          cluster.open = true
          continue
        }
        if (visited.has(n) || next.height > 0 !== raised) continue
        visited.add(n)
        queue.push(n)
      }
    }
    if (raised) stocks.push(cluster)
    else if (!cluster.open) openings.push(cluster)
  }
  return { stocks, openings }
}

export function estimate(
  { cells, open }: Cluster,
  pitch: number,
  edges: Edges
) {
  const xs = cells.map((c) => c.x),
    ys = cells.map((c) => c.y),
    zs = cells.map((c) => c.height)
  return {
    points: cells.length,
    partial: open,
    min: [
      corrected(edges, 0, Math.min(...xs) - pitch / 2),
      corrected(edges, 1, Math.min(...ys) - pitch / 2),
      0,
    ],
    max: [
      corrected(edges, 0, Math.max(...xs) + pitch / 2),
      corrected(edges, 1, Math.max(...ys) + pitch / 2),
      Math.max(...zs),
    ],
    volumeMm3:
      Math.round(
        cells.reduce((sum, c) => {
          const width =
            corrected(edges, 0, c.x + pitch / 2) -
            corrected(edges, 0, c.x - pitch / 2)
          const depth =
            corrected(edges, 1, c.y + pitch / 2) -
            corrected(edges, 1, c.y - pitch / 2)
          return sum + width * depth * c.height
        }, 0) * 100
      ) / 100,
  }
}

/** Extrude a sampled height field to its reference support. Omit internal
 * faces, expose only the step between adjacent heights and leave holes open. */
function mesh(cells: Cell[], pitch: number, edges: Edges) {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = []
  const heights = new Map(cells.map((c) => [c.x + "," + c.y, c.height]))
  const half = pitch / 2
  for (const { x, y, height: h } of cells) {
    for (const axis of [0, 1, 2]) {
      const u = (axis + 1) % 3,
        v = (axis + 2) % 3
      for (const sign of [-1, 1]) {
        const low = [x - half, y - half, 0],
          high = [x + half, y + half, h]
        if (axis !== 2) {
          const nx = axis === 0 ? x + sign * pitch : x,
            ny = axis === 1 ? y + sign * pitch : y
          low[2] = heights.get(nx + "," + ny) ?? 0
          if (low[2] >= h) continue
        }
        const start = positions.length / 3
        for (const corner of [0, 1, 3, 2]) {
          const p = [...low],
            normal = [0, 0, 0]
          if (sign > 0) p[axis] = high[axis]
          normal[axis] = sign
          if (corner & 1) p[u] = high[u]
          if (corner & 2) p[v] = high[v]
          positions.push(
            corrected(edges, 0, p[0]),
            corrected(edges, 1, p[1]),
            p[2]
          )
          normals.push(...normal)
        }
        for (const i of sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2])
          indices.push(start + i)
      }
    }
  }
  return { positions, normals, indices }
}

export function model(stocks: Cluster[], pitch: number, edges: Edges) {
  const parts: GlbPart[] = stocks.map(({ cells }, i) => ({
    name: "Scan " + (i + 1),
    mesh: mesh(cells, pitch, edges),
    material: {
      color: i % 2 ? [0.8, 0.42, 0.1] : [0.15, 0.5, 0.75],
      metallic: 0.25,
      roughness: 0.5,
    },
  }))
  return writeGlbParts(parts, {
    name: "Simulated stock",
    generator: "OpenSpindle",
    extras: {
      source: "simulation",
      pitch,
      estimated: true,
      motionAuthorized: false,
    },
  })
}
