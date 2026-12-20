import type { Box } from "./geometry.ts"
import type { Target } from "./plan.ts"

export type Mask = {
  columns: number
  rows: number
  cell: number
  // Upper left grid corner in bed millimetres. Rows progress toward negative Y.
  left: number
  back: number
  views: readonly Uint8Array[]
}

/** Largest square classified as possible material in every view inside a crop.
 * Pixel agreement is only a way to choose a candidate. It never certifies a descent. */
export function photoTarget(
  mask: Mask,
  box: Box,
  uncertainty: number,
  radius: number
): Target {
  const { columns, rows, cell, left, back, views } = mask
  if (
    !Number.isSafeInteger(columns) ||
    !Number.isSafeInteger(rows) ||
    columns <= 0 ||
    rows <= 0 ||
    ![left, back, cell, radius, uncertainty].every(Number.isFinite) ||
    !(cell > 0 && radius > 0 && uncertainty >= 0) ||
    !views.length ||
    views.some((v) => v.length !== columns * rows)
  )
    throw new RangeError("Invalid simulation mask")
  let best = 0
  let cx = (box.min[0] + box.max[0]) / 2,
    cy = (box.min[1] + box.max[1]) / 2
  let previous = new Uint32Array(columns + 1)
  for (let row = 0; row < rows; row++) {
    const current = new Uint32Array(columns + 1)
    const y = back - row * cell
    for (let col = 0; col < columns; col++) {
      const x = left + col * cell
      if (
        x < box.min[0] ||
        x + cell > box.max[0] ||
        y > box.max[1] ||
        y - cell < box.min[1] ||
        !views.every((v) => v[row * columns + col] === 1)
      )
        continue
      const side = 1 + Math.min(current[col], previous[col], previous[col + 1])
      current[col + 1] = side
      if (side > best) {
        best = side
        cx = x + cell - (side * cell) / 2
        cy = y - cell + (side * cell) / 2
      }
    }
    previous = current
  }
  const span = best * cell
  const reason =
    span <= 2 * (uncertainty + radius)
      ? "Marge visuelle insuffisante près des bords"
      : "Surface probable seulement · dégagement et hauteur non vérifiés"
  return {
    label: box.name,
    box,
    point: [cx, cy, box.max[2]],
    sign: 1,
    axis: 2,
    tolerance: uncertainty,
    reason,
    span,
  }
}
