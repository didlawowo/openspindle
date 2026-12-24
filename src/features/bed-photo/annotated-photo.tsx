import { cn } from "cn"
import type { BedClamp, BedPiece } from "@/domain/fixtures/bed-pieces"
import type { BedPicture } from "@/domain/fixtures/bed-photo"

/** The size of the names drawn on the photo, in bed millimetres. */
const NAME = 9

/** Something of the photo that can be picked on it, and how it is drawn. */
export type Marked<T> = {
  readonly item: T
  readonly name: string
  /** Whether it is taken: what is left out is faint. */
  readonly taken: boolean
  readonly onPick: () => void
}

/** A name on the photo, on a patch of its outline's colour so that it reads over anything. */
function Name({
  x,
  y,
  name,
  clamp = false,
}: {
  x: number
  y: number
  name: string
  clamp?: boolean
}) {
  const width = NAME * (0.7 + name.length * 0.65)
  return (
    <>
      <rect
        x={x - width / 2}
        y={y - NAME * 0.65}
        width={width}
        height={NAME * 1.3}
        rx={NAME * 0.25}
        className={clamp ? "fill-warning" : "fill-primary"}
      />
      <text
        x={x}
        y={y}
        fontSize={NAME}
        textAnchor="middle"
        dominantBaseline="central"
        className={
          clamp ? "fill-warning-foreground" : "fill-primary-foreground"
        }
      >
        {name}
      </text>
    </>
  )
}

/**
 * The bed's photo with the pieces, their cut-outs and the clamps outlined where it shows them.
 * `plane` is the photos on the bed's plane, and the pieces are those found with their tops on it:
 * their real places, which follow from their thickness, are off what the photo shows. A click
 * picks a piece or a clamp; the list beside the photo does the same with the keyboard.
 */
export function AnnotatedPhoto({
  plane,
  pieces,
  clamps,
}: {
  plane: BedPicture
  pieces: readonly (Marked<BedPiece> & {
    /** The names of the cut-outs taken, by their keys. */
    readonly cutouts: ReadonlyMap<string, string>
  })[]
  clamps: readonly Marked<BedClamp>[]
}) {
  const { area, columns, rows, pixels } = plane
  const [width, height] = [area.max[0] - area.min[0], area.max[1] - area.min[1]]
  const cell = width / columns
  const draw = (canvas: HTMLCanvasElement | null) =>
    canvas
      ?.getContext("2d")
      ?.putImageData(
        new ImageData(new Uint8ClampedArray(pixels), columns, rows),
        0,
        0
      )
  /** The drawing's axes: millimetres from the photo's back left corner. */
  const left = (x: number) => x - area.min[0]
  const top = (y: number) => area.max[1] - y
  const look = (taken: boolean) =>
    cn("cursor-pointer", !taken && "opacity-50 [stroke-dasharray:4]")
  return (
    <div
      className="relative overflow-hidden rounded-lg bg-muted"
      aria-hidden="true"
    >
      <canvas ref={draw} width={columns} height={rows} className="w-full" />
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="absolute inset-0 size-full"
      >
        {pieces.map(({ item, name, taken, cutouts, onPick }) => {
          const [x, y] = [left(item.corner[0]), top(item.corner[1])]
          return (
            <g key={name} className={look(taken)} onClick={onPick}>
              <rect
                x={x}
                y={y - item.depth}
                width={item.width}
                height={item.depth}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="fill-primary/15 stroke-primary"
              />
              {item.cutouts.map(({ key, cutout }) => {
                const cutName = cutouts.get(key)
                if (!cutName) return null
                const cutX = x + cutout.x
                const cutY = y - cutout.y - cutout.depth
                return (
                  <g key={key}>
                    <rect
                      x={cutX}
                      y={cutY}
                      width={cutout.width}
                      height={cutout.depth}
                      strokeWidth={2}
                      strokeDasharray="6 4"
                      vectorEffect="non-scaling-stroke"
                      className="fill-none stroke-primary"
                    />
                    <Name
                      x={cutX + cutout.width / 2}
                      y={cutY + cutout.depth / 2}
                      name={cutName}
                    />
                  </g>
                )
              })}
              <Name x={x + NAME} y={y - NAME} name={name} />
            </g>
          )
        })}
        {clamps.map(({ item: { match }, name, taken, onPick }) => {
          const [x, y] = [(match.x + 0.5) * cell, (match.y + 0.5) * cell]
          const turn = (Math.atan2(match.sin, match.cos) * 180) / Math.PI
          return (
            <g key={name} className={look(taken)} onClick={onPick}>
              <rect
                x={x - (match.length * cell) / 2}
                y={y - (match.width * cell) / 2}
                width={match.length * cell}
                height={match.width * cell}
                transform={`rotate(${turn} ${x} ${y})`}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="fill-warning/15 stroke-warning"
              />
              <Name x={x} y={y} name={name} clamp />
            </g>
          )
        })}
      </svg>
    </div>
  )
}
