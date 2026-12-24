import { useId, useMemo } from "react"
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
  useSelectedPlate,
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { bedClamps, bedPieces } from "@/domain/fixtures/bed-pieces"
import type { BedPiece } from "@/domain/fixtures/bed-pieces"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { fixtureSupportHeight } from "@/domain/fixtures/definitions"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { platesFromPhoto } from "@/domain/plate/photo-plates"
import type { TakenPiece } from "@/domain/plate/photo-plates"
import type { Plate } from "@/domain/plate/plate"
import { usePlateBedSetup } from "@/features/prepare/fixtures/plate-fixtures"
import { AppDialog } from "@/features/shell/app-dialog"
import { useBedPicture } from "./bed-picture"
import type { FoundOnBed } from "./bed-picture"

type PieceChoice = {
  readonly taken: boolean
  /** Millimetres; NaN while the field is empty. */
  readonly thickness: number
  readonly cutouts: readonly boolean[]
}

/** The photo's pieces and clamps, chosen for new plates on `plate`'s bed. */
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
  const piecesAt = (thicknesses: readonly number[]) =>
    bedPieces(
      found,
      thicknesses.map((value) => support + (value > 0 ? value : 0))
    )
  /** Whether a piece's middle is on the stock of a plate already there. */
  const already = ({ corner, width, depth }: BedPiece) =>
    plates.some(({ example, setup: { stock, stockAnchor } }) => {
      if (example || !stock) return false
      const x = corner[0] + width / 2 - stockAnchor[0]
      const y = corner[1] + depth / 2 - stockAnchor[1]
      return x > 0 && y > 0 && x < stock.width && y < stock.depth
    })
  const count = found.openings.length
  const form = useForm({
    defaultValues: useMemo(() => {
      const flat = piecesAt(Array<number>(count).fill(NaN))
      return {
        pieces: flat.map((piece): PieceChoice => ({
          taken: piece.square && !already(piece),
          thickness: NaN,
          cutouts: piece.cutouts.map(() => true),
        })),
        clamps: clamps.map(() => true),
      }
      // Deliberately not every dependency: what the dialog opens with
    }, []),
    onSubmit: ({ value }) => {
      const taken = pieces.flatMap((piece, index): TakenPiece[] => {
        const choice = value.pieces[index]
        if (!choice.taken || !piece.square) return []
        const cutouts = piece.cutouts.filter((_, at) => choice.cutouts[at])
        return [
          {
            name: t("bedPieces.piece", { number: index + 1 }),
            piece: { ...piece, cutouts },
            thickness: choice.thickness,
          },
        ]
      })
      const result = workspace.dispatch({
        type: "plates.add",
        plates: platesFromPhoto(
          plate.setup,
          taken,
          clamps.filter((_, index) => value.clamps[index]),
          new Set(clamps.map(({ definition }) => definition.id)),
          t("bedPieces.notice")
        ),
        select: true,
      })
      if (!result.ok) {
        toast.error(t("bedPieces.failed"), { description: result.error })
        return
      }
      onClose()
    },
  })
  const choices = useStore(form.store, (state) => state.values.pieces)
  const thicknesses = choices.map(({ thickness }) => thickness).join()
  const pieces = useMemo(
    () => piecesAt(choices.map(({ thickness }) => thickness)),
    // Deliberately not every dependency: the thicknesses alone move pieces
    [found, support, thicknesses]
  )
  const taken = choices.filter((choice) => choice.taken)
  const lens = found.camera.position[2]
  const ready =
    taken.length > 0 &&
    taken.every(({ thickness }) => thickness > 0 && support + thickness < lens)

  const size = (width: number, depth: number) =>
    `${formatMillimetres(width)} × ${formatMillimetres(depth)}`
  const remarks = (piece: BedPiece) => [
    ...(piece.square ? [] : [t("bedPieces.askew")]),
    ...(piece.cropped ? [t("bedPieces.cropped")] : []),
    ...(already(piece) ? [t("bedPieces.already")] : []),
  ]
  return (
    <AppDialog
      title={t("bedPieces.title")}
      description={t("bedPieces.description")}
      onClose={onClose}
      footer={
        <Button type="submit" form={`${id}-form`} disabled={!ready}>
          {t("bedPieces.add", { count: taken.length })}
        </Button>
      }
    >
      <form
        id={`${id}-form`}
        className="flex flex-col gap-6"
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
              const key = `${id}-piece-${index}`
              return (
                <FieldGroup className="gap-3">
                  <Field orientation="horizontal" data-disabled={!piece.square}>
                    <Checkbox
                      id={key}
                      checked={choice.taken}
                      disabled={!piece.square}
                      onCheckedChange={(checked) => change({ taken: checked })}
                    />
                    <FieldContent>
                      <FieldLabel htmlFor={key}>
                        {t("bedPieces.piece", { number: index + 1 })}
                      </FieldLabel>
                      <FieldDescription>
                        <span className="font-numeric">
                          {t("bedPieces.place", {
                            size: size(piece.width, piece.depth),
                            x: formatMillimetres(piece.corner[0]),
                            y: formatMillimetres(piece.corner[1]),
                          })}
                        </span>
                      </FieldDescription>
                      {remarks(piece).map((remark) => (
                        <FieldDescription key={remark}>
                          {remark}
                        </FieldDescription>
                      ))}
                    </FieldContent>
                  </Field>
                  {choice.taken && (
                    <div className="flex flex-col gap-3 pl-6">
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
                              thickness: event.currentTarget.valueAsNumber,
                            })
                          }
                        />
                      </Field>
                      {piece.cutouts.map((cut, at) => (
                        <Field key={at} orientation="horizontal">
                          <Checkbox
                            id={`${key}-cutout-${at}`}
                            checked={choice.cutouts[at] ?? true}
                            onCheckedChange={(checked) =>
                              change({
                                cutouts: piece.cutouts.map((_, other) =>
                                  other === at
                                    ? checked
                                    : (choice.cutouts[other] ?? true)
                                ),
                              })
                            }
                          />
                          <FieldLabel htmlFor={`${key}-cutout-${at}`}>
                            {t("bedPieces.cutout", {
                              size: size(cut.width, cut.depth),
                            })}
                          </FieldLabel>
                        </Field>
                      ))}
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
            {clamps.map(({ definition, position }, index) => (
              <form.Field key={index} name={`clamps[${index}]`}>
                {(field) => (
                  <Field orientation="horizontal">
                    <Checkbox
                      id={`${id}-clamp-${index}`}
                      checked={field.state.value}
                      onCheckedChange={(checked) => field.handleChange(checked)}
                    />
                    <FieldLabel htmlFor={`${id}-clamp-${index}`}>
                      {t("bedPieces.clamp", {
                        name: definition.name,
                        x: formatMillimetres(position[0]),
                        y: formatMillimetres(position[1]),
                      })}
                    </FieldLabel>
                  </Field>
                )}
              </form.Field>
            ))}
          </FieldSet>
        )}
      </form>
    </AppDialog>
  )
}

/**
 * Adds a plate for each piece of stock the bed's photo shows, once the user has chosen them,
 * typed how thick they are and checked their cut-outs and the clamps (`platesFromPhoto`). The
 * plates go on the selected plate's bed. Nothing moves on the machine.
 */
export function BedPiecesDialog({ onClose }: { onClose: () => void }) {
  const plate = useSelectedPlate()
  const { found } = useBedPicture()
  if (!plate || !found) return null
  return <PieceChoices plate={plate} found={found} onClose={onClose} />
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
