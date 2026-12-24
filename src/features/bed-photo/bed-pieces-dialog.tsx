import { useEffect, useId, useMemo, useRef } from "react"
import { useForm, useStore } from "@tanstack/react-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  useSelectedPlate,
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { bedClamps, bedPieces, endForEnd } from "@/domain/fixtures/bed-pieces"
import type { BedPiece } from "@/domain/fixtures/bed-pieces"
import type { PlanePoint } from "@/domain/fixtures/bed-photo"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { fixtureSupportHeight } from "@/domain/fixtures/definitions"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { photoCommands, photoPlace } from "@/domain/plate/photo-plates"
import type { TakenPiece } from "@/domain/plate/photo-plates"
import { plateLabel } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { usePlateBedSetup } from "@/features/prepare/fixtures/plate-fixtures"
import { AppDialog } from "@/features/shell/app-dialog"
import { currentDialog, openDialog } from "@/features/shell/dialogs"
import { AnnotatedPhoto } from "./annotated-photo"
import { useBedPicture } from "./bed-picture"
import type { FoundOnBed } from "./bed-picture"

type PieceChoice = {
  readonly taken: boolean
  /** The plate whose stock the piece is, or `NEW_PLATE`. */
  readonly onto: string
  /** Millimetres; NaN while the field is empty. */
  readonly thickness: number
  /** The keys of the cut-outs left out. */
  readonly filled: readonly string[]
}

type ClampChoice = {
  readonly taken: boolean
  /** Whether it lies the other way round than first proposed. */
  readonly turned: boolean
}

const NEW_PLATE = "new"
/** How near, in mm, a plate's stock is to its piece to be on it already. */
const PLACED = 3

const letter = (index: number) => String.fromCharCode(65 + index)

/** Whether a point of the bed is over a piece. */
const isOver = ({ corner, width, depth }: BedPiece, [x, y]: PlanePoint) =>
  x > corner[0] &&
  y > corner[1] &&
  x < corner[0] + width &&
  y < corner[1] + depth

/** A plate whose stock is of a piece's size, and where the photo shows it. */
type Candidate = { readonly plate: Plate; readonly place: PlanePoint }

/** For each piece, the plates of the photo's device whose stock it can be, in their order. */
function candidatesOf(
  plates: readonly Plate[],
  found: FoundOnBed,
  pieces: readonly BedPiece[]
): Candidate[][] {
  const matches = plates.flatMap((plate): Candidate[] => {
    const { deviceId, stock } = plate.setup
    if (plate.example || !stock || deviceId !== found.deviceId) return []
    const place = photoPlace(plate.setup, found)
    return place ? [{ plate, place }] : []
  })
  return pieces.map((piece) =>
    matches.filter(({ plate: { setup }, place: [x, y] }) =>
      isOver(piece, [
        x + (setup.stock?.width ?? 0) / 2,
        y + (setup.stock?.depth ?? 0) / 2,
      ])
    )
  )
}

const isPlaced = ({ plate, place }: Candidate) => {
  const [x, y] = plate.setup.stockAnchor
  return Math.hypot(place[0] - x, place[1] - y) <= PLACED
}

/** The photo's pieces and clamps, chosen for plates on `plate`'s bed. */
function PieceChoices({
  plate,
  found,
  onClose,
}: {
  plate: Plate
  found: FoundOnBed
  onClose: () => void
}) {
  const { t } = useTranslation("prepare")
  const id = useId()
  const workspace = useWorkspaceStore()
  const plates = useWorkspace((state) => state.plates)
  const { definitions } = usePlateBedSetup(plate)
  const { fixtures } = plate.setup
  const support = fixtureSupportHeight(fixtures, kitForPlate(plate).tableTop)
  const clamps = useMemo(
    () => bedClamps(found, definitions),
    [found, definitions]
  )
  /** The pieces where the photo shows them: as if their tops were on the bed's plane. */
  const seen = useMemo(() => bedPieces(found, []), [found])
  const candidates = useMemo(() => {
    const others = plates.filter(({ id: other }) => other !== plate.id)
    return candidatesOf([plate, ...others], found, seen)
  }, [plate, plates, found, seen])
  /** Whether a plate has its stock where the photo shows a piece. */
  const already = (index: number) => {
    if (candidates[index].length) return candidates[index].some(isPlaced)
    // A plate whose stock the photo shows elsewhere is not on this piece: it is to be moved.
    const elsewhere = new Set(
      candidates.flat().map(({ plate: { id: other } }) => other)
    )
    return plates.some(({ id: other, example, setup }) => {
      const { stock, stockAnchor } = setup
      if (example || !stock || elsewhere.has(other)) return false
      const { corner, width, depth } = seen[index]
      const x = corner[0] + width / 2 - stockAnchor[0]
      const y = corner[1] + depth / 2 - stockAnchor[1]
      return x > 0 && y > 0 && x < stock.width && y < stock.depth
    })
  }
  const form = useForm({
    defaultValues: useMemo(
      () => ({
        pieces: seen.map(({ square }, index): PieceChoice => ({
          taken: square && !already(index),
          onto: candidates[index].at(0)?.plate.id ?? NEW_PLATE,
          thickness: NaN,
          filled: [],
        })),
        clamps: clamps.map((): ClampChoice => ({ taken: true, turned: false })),
      }),
      // Deliberately not every dependency: what the dialog opens with
      []
    ),
    onSubmit: ({ value }) => {
      const taken = pieces.flatMap((piece, index) => {
        const choice = value.pieces[index]
        return choice.taken ? [{ piece, index, choice }] : []
      })
      const moved = taken.flatMap(({ piece, index }) => {
        const target = targetOf(index)
        return target ? [{ ...target, piece }] : []
      })
      const added = taken.flatMap(({ piece, index, choice }): TakenPiece[] => {
        if (targetOf(index)) return []
        const cutouts = piece.cutouts.filter(
          ({ key }) => !choice.filled.includes(key)
        )
        return [
          {
            name: t("bedPieces.piece", { number: index + 1 }),
            piece: { ...piece, cutouts },
            thickness: choice.thickness,
          },
        ]
      })
      const result = workspace.dispatch({
        type: "batch",
        commands: photoCommands(
          plate.setup,
          {
            added,
            moved,
            clamps: clamps.flatMap(({ fixture }, index) => {
              const choice = value.clamps[index]
              if (!choice.taken) return []
              return [choice.turned ? endForEnd(fixture) : fixture]
            }),
            found: new Set(clamps.map(({ fixture }) => fixture.definition.id)),
          },
          t("bedPieces.notice")
        ),
      })
      if (!result.ok) {
        toast.error(t("bedPieces.failed"), { description: result.error })
        return
      }
      onClose()
      toast.success(t("bedPieces.done", { count: taken.length }), {
        description: t("bedPieces.probeNext"),
        action: {
          label: t("toolbar.probing"),
          onClick: () => openDialog({ kind: "probing" }),
        },
      })
    },
  })
  const choices = useStore(form.store, (state) => state.values.pieces)
  const clampChoices = useStore(form.store, (state) => state.values.clamps)
  /** The plate whose stock a piece is chosen to be; undefined for a new plate. */
  const targetOf = (index: number) =>
    candidates[index].find((entry) => entry.plate.id === choices[index].onto)
  const tops = choices.map(({ thickness }, index) => {
    const setup = targetOf(index)?.plate.setup
    if (setup?.stock) return setup.stockAnchor[2] + setup.stock.height
    return support + (thickness > 0 ? thickness : 0)
  })
  const pieces = useMemo(
    () => bedPieces(found, tops),
    // Deliberately not every dependency: the heights alone move pieces
    [found, tops.join()]
  )
  const lens = found.camera.position[2]
  const takenCount = choices.filter(({ taken }) => taken).length
  const unmeasured = choices.flatMap(({ taken, thickness }, index) => {
    if (!taken || targetOf(index)) return []
    return thickness > 0 && support + thickness < lens ? [] : [index + 1]
  })
  const ready = takenCount > 0 && unmeasured.length === 0
  const hint = (() => {
    if (!takenCount) return t("bedPieces.takeOne")
    if (unmeasured.length)
      return t("bedPieces.giveThickness", {
        count: unmeasured.length,
        pieces: unmeasured.join(", "),
      })
    return null
  })()

  /** The names of a piece's cut-outs, by key: those the photo is drawn with come first. */
  const cutNames = (index: number) => {
    const keys = [...seen[index].cutouts, ...pieces[index].cutouts].map(
      ({ key }) => key
    )
    return new Map(
      [...new Set(keys)].map((key, at) => [
        key,
        `${index + 1}${letter(at).toLowerCase()}`,
      ])
    )
  }
  const size = (width: number, depth: number) =>
    `${formatMillimetres(width)} × ${formatMillimetres(depth)}`
  const placeText = (index: number) => {
    const { corner, width, depth } = pieces[index]
    const target = targetOf(index)
    const stock = target?.plate.setup.stock ?? { width, depth }
    // Finer than a tenth would not be the photo's.
    const [x, y] = (target?.place ?? corner).map(
      (value) => Math.round(value * 10) / 10
    )
    return t("bedPieces.place", {
      size: size(stock.width, stock.depth),
      x: formatMillimetres(x),
      y: formatMillimetres(y),
    })
  }
  const remarks = (index: number) => [
    ...(seen[index].square ? [] : [t("bedPieces.askew")]),
    ...(pieces[index].cropped ? [t("bedPieces.cropped")] : []),
    ...(already(index) ? [t("bedPieces.already")] : []),
  ]
  /** Brings a control of the list into view, ready to use. */
  const focus = (control: string) => document.getElementById(control)?.focus()
  const pieceId = (index: number) => `${id}-piece-${index}`
  const clampId = (index: number) => `${id}-clamp-${index}`

  return (
    <AppDialog
      title={t("bedPieces.title")}
      description={t("bedPieces.description")}
      width="wide"
      onClose={onClose}
      footer={
        <>
          {hint && (
            <FieldDescription id={`${id}-hint`} className="mr-auto self-center">
              {hint}
            </FieldDescription>
          )}
          <Button
            type="submit"
            form={`${id}-form`}
            disabled={!ready}
            aria-describedby={hint ? `${id}-hint` : undefined}
          >
            {t("bedPieces.apply", { count: takenCount })}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-6">
        <div className="sticky top-0 self-start">
          <AnnotatedPhoto
            plane={found.plane}
            pieces={seen.map((piece, index) => ({
              item: piece,
              name: String(index + 1),
              taken: choices[index].taken,
              cutouts: targetOf(index)
                ? new Map()
                : new Map(
                    [...cutNames(index)].filter(
                      ([key]) => !choices[index].filled.includes(key)
                    )
                  ),
              onPick: () =>
                focus(
                  choices[index].taken && !targetOf(index)
                    ? `${pieceId(index)}-thickness`
                    : pieceId(index)
                ),
            }))}
            clamps={clamps.map((clamp, index) => ({
              item: clamp,
              name: letter(index),
              taken: clampChoices[index].taken,
              onPick: () => focus(clampId(index)),
            }))}
          />
        </div>
        <form
          id={`${id}-form`}
          className="flex min-w-0 flex-col gap-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            if (ready) void form.handleSubmit()
          }}
        >
          {pieces.map((piece, index) => (
            <form.Field key={index} name={`pieces[${index}]`}>
              {(field) => {
                const choice = field.state.value
                const change = (patch: Partial<PieceChoice>) =>
                  field.handleChange({ ...choice, ...patch })
                const key = pieceId(index)
                const names = cutNames(index)
                const options = [
                  { value: NEW_PLATE, label: t("bedPieces.newPlate") },
                  ...candidates[index].map(({ plate: target }) => ({
                    value: target.id,
                    label: t("bedPieces.moveStock", {
                      plate: plateLabel(target, plates.indexOf(target)),
                    }),
                  })),
                ]
                return (
                  <FieldGroup className="gap-3">
                    <Field
                      orientation="horizontal"
                      data-disabled={!seen[index].square}
                    >
                      <Checkbox
                        id={key}
                        checked={choice.taken}
                        disabled={!seen[index].square && !choice.taken}
                        onCheckedChange={(checked) =>
                          change({ taken: checked })
                        }
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={key}>
                          {t("bedPieces.piece", { number: index + 1 })}
                        </FieldLabel>
                        <FieldDescription>
                          <span className="font-numeric">
                            {placeText(index)}
                          </span>
                        </FieldDescription>
                        {remarks(index).map((remark) => (
                          <FieldDescription key={remark}>
                            {remark}
                          </FieldDescription>
                        ))}
                      </FieldContent>
                    </Field>
                    {choice.taken && (
                      <div className="flex flex-col gap-3 pl-6">
                        {options.length > 1 && (
                          <Field>
                            <FieldLabel htmlFor={`${key}-onto`}>
                              {t("bedPieces.use")}
                            </FieldLabel>
                            <Select
                              items={options}
                              value={choice.onto}
                              onValueChange={(onto) => {
                                if (onto !== null) change({ onto })
                              }}
                            >
                              <SelectTrigger
                                id={`${key}-onto`}
                                className="w-full min-w-0"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  {options.map(({ value, label }) => (
                                    <SelectItem key={value} value={value}>
                                      {label}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                        {!targetOf(index) && (
                          <>
                            <Field>
                              <FieldLabel htmlFor={`${key}-thickness`}>
                                {t("bedPieces.thickness")}
                              </FieldLabel>
                              <Input
                                id={`${key}-thickness`}
                                type="number"
                                step="any"
                                min={0}
                                className="font-numeric"
                                value={
                                  Number.isNaN(choice.thickness)
                                    ? ""
                                    : choice.thickness
                                }
                                onBlur={field.handleBlur}
                                onChange={(event) =>
                                  change({
                                    thickness:
                                      event.currentTarget.valueAsNumber,
                                  })
                                }
                              />
                            </Field>
                            {piece.cutouts.map(({ key: cut, cutout }) => (
                              <Field key={cut} orientation="horizontal">
                                <Checkbox
                                  id={`${key}-${cut}`}
                                  checked={!choice.filled.includes(cut)}
                                  onCheckedChange={(checked) =>
                                    change({
                                      filled: checked
                                        ? choice.filled.filter(
                                            (other) => other !== cut
                                          )
                                        : [...choice.filled, cut],
                                    })
                                  }
                                />
                                <FieldLabel htmlFor={`${key}-${cut}`}>
                                  {t("bedPieces.cutout", {
                                    name: names.get(cut),
                                    size: size(cutout.width, cutout.depth),
                                  })}
                                </FieldLabel>
                              </Field>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </FieldGroup>
                )
              }}
            </form.Field>
          ))}
          {clamps.length > 0 && (
            <FieldSet>
              <FieldLegend>{t("bedPieces.clamps")}</FieldLegend>
              {clamps.map(({ fixture }, index) => (
                <form.Field key={index} name={`clamps[${index}]`}>
                  {(field) => {
                    const { taken, turned } = field.state.value
                    const { definition, position, rotation } = turned
                      ? endForEnd(fixture)
                      : fixture
                    return (
                      <Field orientation="horizontal">
                        <Checkbox
                          id={clampId(index)}
                          checked={taken}
                          onCheckedChange={(checked) =>
                            field.handleChange({ taken: checked, turned })
                          }
                        />
                        <FieldContent>
                          <FieldLabel htmlFor={clampId(index)}>
                            {t("bedPieces.clamp", {
                              letter: letter(index),
                              name: definition.name,
                            })}
                          </FieldLabel>
                          <FieldDescription>
                            <span className="font-numeric">
                              {t("bedPieces.clampPlace", {
                                x: formatMillimetres(position[0]),
                                y: formatMillimetres(position[1]),
                                angle: rotation[2],
                              })}
                            </span>
                          </FieldDescription>
                        </FieldContent>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!taken}
                          aria-label={t("bedPieces.turnClamp", {
                            letter: letter(index),
                          })}
                          onClick={() =>
                            field.handleChange({ taken, turned: !turned })
                          }
                        >
                          {t("bedPieces.turn")}
                        </Button>
                      </Field>
                    )
                  }}
                </form.Field>
              ))}
            </FieldSet>
          )}
        </form>
      </div>
    </AppDialog>
  )
}

/**
 * Brings the pieces of stock the bed's photo shows to the project, checked on the photo: each
 * becomes a plate of its own, once its thickness is typed, or is the stock of a plate of that
 * size, which moves there; the clamps become fixtures (`photoCommands`). New plates go on the
 * selected plate's bed. Nothing moves on the machine; Probing is offered next.
 */
export function BedPiecesDialog({ onClose }: { onClose: () => void }) {
  const plate = useSelectedPlate()
  const { found } = useBedPicture()
  if (!plate || !found) return null
  return <PieceChoices plate={plate} found={found} onClose={onClose} />
}

/** Opens the dialog on each photo taken while the caller is shown, when it has pieces to offer. */
export function useOfferBedPieces() {
  const { found } = useBedPicture()
  const reason = useBedPiecesReason()
  const offered = useRef(found)
  useEffect(() => {
    if (offered.current === found) return
    offered.current = found
    if (found && reason === null && currentDialog() === null)
      openDialog({ kind: "bed-pieces" })
  }, [found, reason])
}

/** Why the photo has no piece to add to the selected plate's bed; null when it has. */
export function useBedPiecesReason(): string | null {
  const { t } = useTranslation("prepare")
  const plate = useSelectedPlate()
  const { found } = useBedPicture()
  if (!found) return t("bedPhoto.placeNoPhoto")
  if (!plate) return t("bedPieces.noPlate")
  if (plate.setup.deviceId !== found.deviceId) return t("bedPhoto.otherDevice")
  if (!found.openings.length) return t("bedPieces.none")
  return null
}
