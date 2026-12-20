import { useId } from "react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { toast } from "sonner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { OptionSelect } from "@/components/option-select"
import type { Option } from "@/components/option-select"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Hint } from "@/components/workspace/hint"
import {
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import type { ProbingOperation } from "@/domain/operations/kinds"
import type { Plate } from "@/domain/plate/plate"
import {
  PROBING_STRATEGIES,
  runsWith,
  strategyBlocked,
  strategyUnsupported,
  withStrategy,
} from "@/domain/probing/strategies"
import type {
  MachineProbing,
  ProbingStrategy,
  StrategyId,
} from "@/domain/probing/strategy"
import { formatToolNumber } from "@/domain/tools/format"
import { probeProfile } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import { boundTools } from "@/domain/tools/tool-table"
import type { WorkspaceCommand } from "@/domain/workspace/workspace"
import {
  probeNumber,
  profileText,
  sharedReplacement,
  sharedReplacementText,
  strandedBy,
  strandedText,
} from "@/features/probing/probe-tools"
import {
  strategyDescriptionFor,
  strategyLabelFor,
} from "@/features/probing/strategy-copy"

const ROW = "grid grid-cols-2 items-center gap-3"

/** A probe the Probe select lists, with what choosing it replaces for other operations. */
type ProbeOption = Option<string> & { replaces?: string }

/** A probe's ball, its diameter, as 3D probing takes it: "Ø 3 mm ball". */
const ballText = (t: TFunction<"prepare">, { diameter }: Tool) =>
  diameter === null
    ? t("probing.noBallDiameter")
    : t("probing.ball", {
        diameter: formatToolNumber(diameter, "millimeters"),
      })

/**
 * A probing operation's strategy, then its probe: the strategies of its task the machine
 * supports, a select only where there is more than one, those that cannot run on the plate
 * disabled with why; and the library probes that can perform the strategy on the machine
 * (`runsWith`). Another strategy keeps the operation's other parameters (`withStrategy`), and a
 * name that is still the strategy's label follows it. A probe goes in the number the machine's
 * firmware needs it in, replacing what the plate's table holds there for every operation that
 * uses it, as assigning a tool does; a probe that would replace another operation's says so while
 * the pointer rests on it.
 */
export function ProbingChoiceFields({
  plate,
  operation,
  machine,
  strategy,
}: {
  plate: Plate
  operation: ProbingOperation
  machine: MachineProbing
  strategy: ProbingStrategy
}) {
  const { t } = useTranslation("prepare")
  const { t: pt } = useTranslation("probing")
  const id = useId()
  const workspace = useWorkspaceStore()
  const library = useWorkspace((state) => state.tools)
  const { source } = operation
  const target = { plateId: plate.id, operationId: operation.id }
  const toolId = boundTools(plate, operation).get(source.probe) ?? null
  const tool = library.find((item) => item.id === toolId)
  const profile = tool ? probeProfile(tool) : null

  const probes = library.filter((item) => {
    const itemProfile = probeProfile(item)
    return itemProfile !== null && runsWith(strategy, itemProfile, machine)
  })
  // The bound tool stays listed when the strategy cannot run with it, so the select names it.
  const probeOptions: ProbeOption[] = [
    ...(tool && probes.includes(tool)
      ? []
      : [
          {
            value: toolId ?? "",
            label:
              tool?.name ??
              (toolId ? t("tools.missingFromLibrary") : t("probing.noProbe")),
            disabled: true,
          },
        ]),
    ...probes.map((item) => {
      const replaced = sharedReplacement(plate, operation, item, machine)
      const stranded =
        replaced &&
        strandedText(
          pt,
          strandedBy(
            pt,
            plate,
            replaced.entry.number,
            item,
            machine,
            operation.id
          )
        )
      return {
        value: item.id,
        label: item.name,
        replaces:
          replaced &&
          [
            sharedReplacementText(pt, replaced, library),
            ...(stranded ? [`${stranded}.`] : []),
          ].join(" "),
      }
    }),
  ]
  const strategies = PROBING_STRATEGIES.filter(
    (item) =>
      item.task === source.task && strategyUnsupported(item, machine) === null
  )
  const strategyOptions: Option<StrategyId>[] = strategies.map((item) => {
    const reason =
      item.id === strategy.id ? null : strategyBlocked(item, plate, machine)
    return reason === null
      ? { value: item.id, label: strategyLabelFor(pt, item) }
      : {
          value: item.id,
          label: strategyLabelFor(pt, item),
          disabled: true,
          reason,
        }
  })
  const probeHint = [
    `T${source.probe}`,
    ...(profile ? [profileText(pt, profile)] : []),
    ...(tool && source.task === "origin" ? [ballText(t, tool)] : []),
  ].join(" · ")

  const dispatch = (commands: WorkspaceCommand[]) => {
    const result = workspace.dispatch({ type: "batch", commands })
    if (!result.ok) toast.error(result.error)
  }
  const changeProbe = (nextId: string) => {
    const next = probes.find((item) => item.id === nextId)
    const nextProfile = next && probeProfile(next)
    if (!next || !nextProfile || next === tool) return
    const number = probeNumber(operation, nextProfile, machine)
    dispatch([
      ...(number === source.probe
        ? []
        : [
            {
              type: "operation.source" as const,
              ...target,
              source: { ...source, probe: number },
              expectedRevision: operation.revision,
            },
          ]),
      {
        type: "operation.tools",
        ...target,
        tools: new Map([[number, next.id]]),
      },
    ])
  }
  const changeStrategy = (nextId: StrategyId) => {
    const next = strategies.find((item) => item.id === nextId)
    const nextSource =
      next && next.id !== strategy.id && withStrategy(source, next)
    if (!next || !nextSource) return
    dispatch([
      {
        type: "operation.source",
        ...target,
        source: nextSource,
        expectedRevision: operation.revision,
      },
      // A name that is still the strategy's — in the interface's language or in the domain's
      // English — follows it, renamed to the next strategy's in the interface's language.
      ...(operation.name === strategy.label ||
      operation.name === strategyLabelFor(pt, strategy)
        ? [
            {
              type: "operation.rename" as const,
              ...target,
              name: strategyLabelFor(pt, next),
            },
          ]
        : []),
    ])
  }

  return (
    <FieldGroup className="gap-3">
      {strategies.length > 1 && (
        <Field orientation="horizontal" className={ROW}>
          <FieldLabel htmlFor={`${id}-strategy`}>
            <Hint text={strategyDescriptionFor(pt, strategy)}>
              {t("probing.strategy")}
            </Hint>
          </FieldLabel>
          <OptionSelect
            id={`${id}-strategy`}
            className="w-full min-w-0"
            aria-description={strategyDescriptionFor(pt, strategy)}
            options={strategyOptions}
            value={strategy.id}
            onValueChange={changeStrategy}
          />
        </Field>
      )}
      <Field orientation="horizontal" className={ROW}>
        <FieldLabel htmlFor={`${id}-probe`}>
          <Hint text={probeHint}>{t("probing.probe")}</Hint>
        </FieldLabel>
        {/* OptionSelect's options carry no note of what choosing them changes. */}
        <Select
          items={probeOptions}
          value={toolId ?? ""}
          onValueChange={(next) => {
            if (next !== null) changeProbe(next)
          }}
        >
          <SelectTrigger
            id={`${id}-probe`}
            className="w-full min-w-0"
            aria-description={probeHint}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {probeOptions.map((option) => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  title={option.replaces}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
    </FieldGroup>
  )
}
