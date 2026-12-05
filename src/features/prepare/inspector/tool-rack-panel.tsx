import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel, FieldSet, FieldLegend } from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import {
  CoordinateInput,
  PointFieldSet,
} from "@/components/workspace/coordinate-input"
import {
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import { kitForPlate } from "@/domain/fixtures/catalog"
import type { ToolRack } from "@/domain/fixtures/tool-rack"
import type { Plate } from "@/domain/plate/plate"

const directions = [
  { value: "+X", label: "+X" },
  { value: "-X", label: "-X" },
  { value: "+Y", label: "+Y" },
  { value: "-Y", label: "-Y" },
] as const

export function ToolRackPanel({ plate }: { plate: Plate }) {
  const { t } = useTranslation("prepare")
  const workspace = useWorkspaceStore()
  const tools = useWorkspace((state) => state.tools)
  const template = kitForPlate(plate).toolRack
  const rack = plate.setup.toolRack
  if (!template) return null
  const configure = (next: ToolRack | null) => {
    const result = workspace.dispatch({
      type: "rack.configure",
      plateId: plate.id,
      rack: next,
    })
    if (!result.ok) toast.error(result.error)
  }
  if (!rack)
    return (
      <Button variant="outline" onClick={() => configure(template)}>
        {t("rack.configure")}
      </Button>
    )
  const options = [
    { value: "", label: t("rack.empty") },
    ...tools.map((tool) => ({ value: tool.id, label: tool.name })),
  ]
  return (
    <FieldSet>
      <FieldLegend>{t("rack.title")}</FieldLegend>
      <PointFieldSet
        label={t("rack.size")}
        value={rack.slotSize}
        onChange={(slotSize) => configure({ ...rack, slotSize })}
      />
      <Field>
        <FieldLabel>{t("rack.approach")}</FieldLabel>
        <CoordinateInput
          axis="Z"
          unit="mm"
          label={t("rack.approach")}
          value={rack.approachHeight}
          onCommit={(approachHeight) =>
            configure({ ...rack, approachHeight })
          }
        />
      </Field>
      <Field>
        <FieldLabel>{t("rack.safeTravel")}</FieldLabel>
        <CoordinateInput
          axis="Z"
          unit="mm"
          label={t("rack.safeTravel")}
          value={rack.safeTravelHeight}
          onCommit={(safeTravelHeight) =>
            configure({ ...rack, safeTravelHeight })
          }
        />
      </Field>
      <Field>
        <FieldLabel>{t("rack.direction")}</FieldLabel>
        <OptionSelect
          aria-label={t("rack.direction")}
          value={rack.clearanceDirection}
          options={directions}
          onValueChange={(clearanceDirection) =>
            configure({ ...rack, clearanceDirection })
          }
        />
      </Field>
      {rack.slots.map((slot, index) => (
        <FieldSet key={index}>
          <FieldLegend>{t("rack.slot", { number: index + 1 })}</FieldLegend>
          <PointFieldSet
            label={t("rack.position", { number: index + 1 })}
            value={slot.position}
            onChange={(position) =>
              configure({
                ...rack,
                slots: rack.slots.map((item, at) =>
                  at === index ? { ...item, position } : item
                ),
              })
            }
          />
          <OptionSelect
            aria-label={t("rack.tool", { number: index + 1 })}
            options={options}
            value={slot.toolId ?? ""}
            onValueChange={(id) => {
              const result = workspace.dispatch({
                type: "rack.assign",
                plateId: plate.id,
                slot: index + 1,
                toolId: id || null,
              })
              if (!result.ok) toast.error(result.error)
            }}
          />
        </FieldSet>
      ))}
      <Button variant="outline" onClick={() => configure(null)}>
        {t("rack.remove")}
      </Button>
    </FieldSet>
  )
}
