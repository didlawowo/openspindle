import { ArrowLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field"
import { targetPlate } from "@/app/workspace/defaults"
import { selectedPlate, useWorkspace } from "@/app/workspace/workspace-context"
import { DEFAULT_KIT, kitForPlate } from "@/domain/fixtures/catalog"
import type { Plate } from "@/domain/plate/plate"
import {
  PROBING_STRATEGIES,
  newProbingOperation,
  strategyBlocked,
  strategyUnsupported,
} from "@/domain/probing/strategies"
import type { MachineProbing, ProbingStrategy } from "@/domain/probing/strategy"
import { isProbe } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import { probingIcon } from "@/features/prepare/operation-icon"
import {
  defaultProbe,
  entryText,
  replacedEntry,
  strandedBy,
  strandedText,
  strategyProbes,
} from "@/features/probing/probe-tools"
import { AppDialog } from "@/features/shell/app-dialog"
import { useImportContext } from "@/features/shell/use-import"
import { ItemGroup } from "@/components/ui/item"
import type { FixtureKit } from "@/domain/fixtures/fixture-kit"
import { useStrategyPicture } from "@/features/probing/use-strategy-picture"
import {
  strategyDescriptionFor,
  strategyLabelFor,
} from "@/features/probing/strategy-copy"
import { StrategyItem } from "./strategy-item"
import { useAddOperation } from "./use-add-operation"
import type { AddedOperation } from "./use-add-operation"

/** What Probing adds, as the toolbar and Add operation offer it. */
export function useProbingDescription() {
  const { t } = useTranslation("prepare")
  return t("probing.description")
}

/**
 * Why Probing cannot add an operation where adding would put it (the selected plate, or a new
 * plate from the default kit): its machine has no probing, or the tool library no probe. Null
 * when it can.
 */
export function useProbingReason(): string | null {
  const { t } = useTranslation("prepare")
  const library = useWorkspace((state) => state.tools)
  const plate = useWorkspace(selectedPlate)
  const kit = plate ? kitForPlate(plate) : DEFAULT_KIT
  if (!kit.probing) return t("probing.noProbing", { kit: kit.name })
  if (!library.some(isProbe)) return t("probing.noProbeInLibrary")
  return null
}

/**
 * How Probing offers a strategy for the plate: the probe it adds the operation with
 * (`defaultProbe`), and what that probe replaces in the plate's table, if anything; or why it
 * cannot be picked: the machine does not support it, it cannot run on the plate, or no probe of
 * the tool library can perform it.
 */
function strategyOffer(
  t: TFunction<"prepare">,
  pt: TFunction<"probing">,
  strategy: ProbingStrategy,
  plate: Plate,
  machine: MachineProbing,
  library: readonly Tool[]
): { tool: Tool; replaces: string | null } | { reason: string } {
  const reason =
    strategyUnsupported(strategy, machine) ??
    strategyBlocked(strategy, plate, machine)
  if (reason !== null) return { reason }
  const tool = defaultProbe(strategy, plate, library, machine)
  if (!tool) {
    // Where every probe it runs with is refused, the first says why.
    const refused = strategyProbes(strategy, library, machine).at(0)?.refused
    return { reason: refused ?? t("probing.noProbeForThis") }
  }
  const replaced = replacedEntry(plate, tool, machine)
  if (!replaced) return { tool, replaces: null }
  const stranded = strandedText(
    pt,
    strandedBy(pt, plate, replaced.number, tool, machine)
  )
  return {
    tool,
    replaces: [
      t("probing.usesReplaces", {
        tool: tool.name,
        entry: entryText(pt, replaced, library),
      }),
      ...(stranded ? [`${stranded}.`] : []),
    ].join(" "),
  }
}

/**
 * A new probing operation for the plate it goes to, named `name` — the strategy's name in the
 * interface's language. Where the plate's table holds another tool in the number the machine
 * needs the probe in, adding puts the probe there instead.
 */
function probingOperation(
  plate: Plate,
  tool: Tool,
  strategy: ProbingStrategy,
  machine: MachineProbing,
  name: string
): AddedOperation {
  const added = newProbingOperation(plate, tool, strategy, machine, name)
  const replaced = replacedEntry(plate, tool, machine)
  return replaced
    ? { ...added, assignedTools: new Map([[replaced.number, tool.id]]) }
    : added
}

/**
 * Probing's strategies, what the operation is to do, in their order: those the plate's machine
 * cannot do there, or no library probe can, unavailable with why. Choosing one adds its operation
 * with the probe `defaultProbe` picks, saying so where that probe replaces another tool in the
 * plate's table, and selects it; the inspector's Probe changes the probe. `onBack` leads out,
 * such as back to Add operation's sources.
 */
export function ProbingSteps({
  onAdded,
  onBack,
}: {
  onAdded: () => void
  onBack?: () => void
}) {
  const { t } = useTranslation("prepare")
  const library = useWorkspace((state) => state.tools)
  const selected = useWorkspace(selectedPlate)
  const context = useImportContext()
  const add = useAddOperation({ stock: false })
  // The plate adding puts the operation on: its machine, and what its table holds.
  const plate = targetPlate(selected, context(), false)
  const kit = kitForPlate(plate)
  const machine = kit.probing
  if (!machine)
    return (
      <FieldDescription>
        {t("probing.noProbing", { kit: kit.name })}
      </FieldDescription>
    )

  return (
    <div className="flex flex-col gap-4">
      {onBack && (
        <Button variant="ghost" className="self-start" onClick={onBack}>
          <ArrowLeft />
          {t("probing.allSources")}
        </Button>
      )}
      {/* Setting up a job: inspection may join it as a group of its own. */}
      <FieldSet>
        <FieldLegend>{t("probing.setup")}</FieldLegend>
        <ItemGroup className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {PROBING_STRATEGIES.map((strategy) => (
            <StrategyChoice
              key={strategy.id}
              strategy={strategy}
              plate={plate}
              kit={kit}
              library={library}
              onSelect={(tool, name) => {
                if (
                  add((target) =>
                    probingOperation(target, tool, strategy, machine, name)
                  )
                )
                  onAdded()
              }}
            />
          ))}
        </ItemGroup>
      </FieldSet>
    </div>
  )
}

/**
 * A strategy as Probing offers it for the plate (`strategyOffer`), with a picture of how it
 * probes with the probe it adds the operation with, or else with the first that can perform it.
 * Choosing it hands its probe and its name in the interface's language to `onSelect`.
 */
export function StrategyChoice({
  strategy,
  plate,
  kit,
  library,
  onSelect,
}: {
  strategy: ProbingStrategy
  plate: Plate
  kit: FixtureKit
  library: readonly Tool[]
  onSelect: (tool: Tool, name: string) => void
}) {
  const { t } = useTranslation("prepare")
  const { t: pt } = useTranslation("probing")
  const machine = kit.probing!
  const offer = strategyOffer(t, pt, strategy, plate, machine, library)
  const shown =
    "tool" in offer
      ? offer.tool
      : (strategyProbes(strategy, library, machine).at(0)?.tool ?? null)
  const picture = useStrategyPicture(strategy, shown, kit, library)
  const Icon = probingIcon(strategy)
  const label = strategyLabelFor(pt, strategy)
  return (
    <StrategyItem
      title={label}
      description={strategyDescriptionFor(pt, strategy)}
      picture={picture}
      icon={<Icon />}
      note={"tool" in offer ? offer.replaces : null}
      reason={"reason" in offer ? offer.reason : null}
      onSelect={() => {
        if ("tool" in offer) onSelect(offer.tool, label)
      }}
    />
  )
}

/** Probing from the toolbar: the picker on its own. */
export function ProbingPicker({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("prepare")
  return (
    <AppDialog title={t("probing.title")} width="wide" onClose={onClose}>
      <ProbingSteps onAdded={onClose} />
    </AppDialog>
  )
}
