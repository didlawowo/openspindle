import { formatMillimetres } from "@/domain/geometry/millimetres"
import {
  PHOTO_MARGIN,
  PLACEMENT_MARGIN,
  STOCK,
} from "@/domain/probing/tasks/origin/reach"
import type {
  OperationReach,
  ReachHazard,
} from "@/domain/probing/tasks/origin/reach"
import type { CompiledPlate } from "@/domain/compile/compile"
import type { DesignRuleCheck } from "@/domain/design-rules/check"
import {
  PLATE_SUBJECT,
  blocking,
  diagnosticOperation,
  keyDiagnostics,
  operationSubject,
} from "@/domain/diagnostics"
import type { Diagnostic, QuickFix, Severity } from "@/domain/diagnostics"
import type { Plate } from "@/domain/plate/plate"
import { PLATE_CHAIN } from "@/domain/plate/run-rules"
import { failureDiagnostic } from "@/domain/rules/diagnostics"
import type { StageFailure } from "@/domain/rules/stages"
import { QUICK_FIX_LABELS } from "@/features/prepare/quick-fix"
import type { MachineSnapshot } from "@/machine/contract"
import type { PrepareSearch } from "@/routes/_workspace/prepare"
import type { ProgramCheck } from "./program-check"
import type { JobT } from "./job-view"

/** What a check offers to resolve it: a Prepare or Device link, or a machine action. */
export type RunFix =
  | {
      readonly kind: "prepare"
      readonly label: string
      readonly search: PrepareSearch
    }
  | { readonly kind: "device"; readonly label: string }
  | { readonly kind: "read-anchors"; readonly label: string }
  /** Opens the height map the machine applies, with its work Z. */
  | { readonly kind: "height-map"; readonly label: string }
  /** Checks the plate's design rules in Prepare, which shows what the check finds. */
  | {
      readonly kind: "design-rules"
      readonly label: string
      readonly plateId: string
    }

export type RunCheckStatus = "pass" | "fail" | "pending"

/** A problem a check lists, and what resolves it. */
export type RunIssue = {
  readonly key: string
  readonly severity: Severity
  readonly problem: string
  readonly suggestion: string
}

export type RunCheckResult = {
  readonly status: RunCheckStatus
  /** Why the check fails or waits; on a pass, a note that does not block Run. */
  readonly reason?: string
  readonly fix?: RunFix
  /** A pass whose note is a warning: Run is allowed, but it is worth a look first. */
  readonly warning?: boolean
  /** The first problems behind the reason, each with what resolves it. */
  readonly issues?: readonly RunIssue[]
}

/** Everything the checks read: the plate to run and the machine that would run it. */
export type RunContext = {
  readonly plate: Plate | null
  readonly compiled: CompiledPlate | null
  /** `plateDiagnostics` of the plate: everything that blocks or qualifies Run. */
  readonly diagnostics: readonly Diagnostic[]
  /**
   * What Run's rules find of the plate (or its absence) and its operations against the connected
   * machine (e.g. anchors read from it), in the order the rules find them.
   */
  readonly runFailures: readonly StageFailure<"run">[]
  /** What the plate breaks of the project's design rules; null without a plate. */
  readonly designRules: DesignRuleCheck | null
  readonly snapshot: MachineSnapshot
  readonly check: ProgramCheck
  /**
   * The plate whose stock touches this plate's, as the Plates list names it: two plates on one
   * bed cannot overlap. Null when the plate is clear of the others.
   */
  readonly stockConflict: string | null
  /** What in the plate's Outside corners could break the probe (`plateReach`); none when clear. */
  readonly probeReach: readonly OperationReach[]
}

/** One row of the Run checklist: a named condition of Run, as it shows for the context. */
export type RunCheckRow = {
  readonly id: string
  /** The row's label, a key of the `job` namespace. */
  readonly label: string
  readonly show: (context: RunContext, t: JobT) => RunCheckResult
}

const pass = (reason?: string, fix?: RunFix): RunCheckResult => ({
  status: "pass",
  reason,
  fix,
})
const pending = (reason: string): RunCheckResult => ({
  status: "pending",
  reason,
})
const fail = (reason: string, fix?: RunFix): RunCheckResult => ({
  status: "fail",
  reason,
  fix,
})

const openDevice = (t: JobT): RunFix => ({
  kind: "device",
  label: t("fix.openDevice"),
})
const openPrepare = (t: JobT): RunFix => ({
  kind: "prepare",
  label: t("fix.openPrepare"),
  search: {},
})

/** Diagnostic quick fixes lead to Prepare, except machine actions, which run here. */
export function fixFor(diagnostic: Diagnostic, t: JobT): RunFix {
  const fix = diagnostic.fix
  const operation = diagnosticOperation(diagnostic)
  if (!fix)
    return {
      kind: "prepare",
      label: operation ? t("fix.openOperation") : t("fix.openPrepare"),
      search: operation ? { operation } : {},
    }
  const label = QUICK_FIX_LABELS[fix.kind]
  switch (fix.kind) {
    case "assign-rack":
    case "assign-tool":
      return { kind: "prepare", label, search: { panel: "tools" } }
    case "edit-operation":
      return { kind: "prepare", label, search: { operation: fix.operationId } }
    case "read-anchors":
      return { kind: "read-anchors", label }
    case "show-height-map":
      return { kind: "height-map", label }
    case "resolve-rule":
      return {
        kind: "prepare",
        label: t("fix.openOperation"),
        search: { operation: fix.operationId },
      }
  }
}

const OPERATION_FIXES: ReadonlySet<QuickFix["kind"]> = new Set([
  "edit-operation",
])

const isToolDiagnostic = (diagnostic: Diagnostic) =>
  diagnostic.fix?.kind === "assign-tool" || diagnostic.code.startsWith("tool-")
const isOperationDiagnostic = (diagnostic: Diagnostic) =>
  diagnostic.fix !== undefined && OPERATION_FIXES.has(diagnostic.fix.kind)
/** Whatever the tool and operation checks do not claim, so every error blocks through one check. */
const isProgramDiagnostic = (diagnostic: Diagnostic) =>
  !isToolDiagnostic(diagnostic) && !isOperationDiagnostic(diagnostic)

const summary = (diagnostic: Diagnostic, count: number, t: JobT) =>
  count > 1
    ? `${diagnostic.message} ${t("check.more", { count: count - 1 })}`
    : diagnostic.message

/** Errors fail the check; warnings pass with a note. */
function diagnosticsResult(
  diagnostics: readonly Diagnostic[],
  t: JobT
): RunCheckResult {
  const errors = blocking(diagnostics)
  const error = errors.at(0)
  if (error) return fail(summary(error, errors.length, t), fixFor(error, t))
  const warning = diagnostics.at(0)
  return warning
    ? {
        ...pass(summary(warning, diagnostics.length, t), fixFor(warning, t)),
        warning: true,
      }
    : pass()
}

const compiles = (compiled: CompiledPlate | null) =>
  !!compiled &&
  compiled.mode !== "empty" &&
  !blocking(compiled.diagnostics).length

/** A failure of Run's rules as a diagnostic, about what its rule names, else its operation or the plate. */
const runDiagnostic = (failure: StageFailure<"run">) =>
  failureDiagnostic(
    failure,
    failure.first.operation
      ? operationSubject(failure.first.operation.id)
      : PLATE_SUBJECT
  )

export const deviceConnected: RunCheckRow = {
  id: "device",
  label: "check.device",
  show: ({ snapshot }, t) => {
    const { status, device, error } = snapshot.connection
    if (status === "connected") return pass(device?.name)
    if (status === "connecting") return pending(t("check.connecting"))
    return fail(error ?? t("check.connectFirst"), {
      kind: "device",
      label: t("fix.connect"),
    })
  },
}

/**
 * The plate chain's failure (no plate, or one without operations: Prepare reports nothing for an
 * empty plate, but there is nothing to run yet), else what the plate's program reports.
 */
export const platesClear: RunCheckRow = {
  id: "plates-clear",
  label: "check.platesClear",
  show: ({ plate, stockConflict }, t) => {
    if (!plate) return pending(t("check.waitsForPlate"))
    if (!stockConflict) return pass()
    return fail(
      t("check.platesOverlap", { plate: stockConflict }),
      openPrepare(t)
    )
  },
}

/** A piece's name in a message: the plate's own stock is "the stock", in the checklist's language. */
const pieceName = (name: string, t: JobT) =>
  name === STOCK ? t("check.probeTheStock") : name

/** Why a probe's run could hit something, in the words of the Run checklist. */
export function reachProblem(
  plate: Plate,
  reach: OperationReach,
  hazard: ReachHazard,
  t: JobT
): string {
  const operation =
    // Stryker disable next-line OptionalChaining,StringLiteral -- a reach comes from one of the plate's own operations
    plate.operations.find(({ id }) => id === reach.operationId)?.name ?? ""
  const values = {
    operation,
    piece: pieceName(reach.piece, t),
    margin: PLACEMENT_MARGIN,
  }
  switch (hazard.kind) {
    case "start-off":
      if (hazard.blocking) return t("check.probeStartOffHits", values)
      return t("check.probeStartOffNear", values)
    case "lands-on-piece": {
      const distance = Math.ceil(hazard.distance)
      if (hazard.blocking)
        return t("check.probeLandsOnPieceHits", { ...values, distance })
      return t("check.probeLandsOnPieceNear", { ...values, distance })
    }
    case "below-piece":
      return t("check.probeBelowPiece", {
        ...values,
        thickness: formatMillimetres(hazard.thickness),
      })
    case "lands-on": {
      const name = pieceName(hazard.name, t)
      if (hazard.blocking)
        return t("check.probeLandsOnHits", { ...values, name })
      return t("check.probeLandsOnNear", { ...values, name })
    }
    case "sweeps": {
      const name = pieceName(hazard.name, t)
      if (hazard.blocking)
        return t("check.probeSweepsHits", { ...values, name })
      return t("check.probeSweepsNear", { ...values, name })
    }
    case "travels-into": {
      const name = pieceName(hazard.name, t)
      if (hazard.blocking)
        return t("check.probeTravelsHits", { ...values, name })
      return t("check.probeTravelsNear", { ...values, name })
    }
    case "near-photo":
      return t("check.probeNearPhoto", {
        ...values,
        name: hazard.name,
        margin: PHOTO_MARGIN,
      })
    case "start-too-low":
      return t("check.probeStartTooLow", {
        ...values,
        top: formatMillimetres(hazard.top),
      })
    case "start-over-cutout":
      if (hazard.blocking) return t("check.probeStartCutoutHits", values)
      return t("check.probeStartCutoutNear", values)
    case "side-cut-out":
      if (hazard.blocking) return t("check.probeSideCutoutHits", values)
      return t("check.probeSideCutoutNear", values)
    case "out-of-travel":
      return t("check.probeOutOfTravel", values)
  }
}

/** The first of the plate's corners' hazards that blocks, or else, with `blocks` false, that warns. */
function firstHazard(
  probeReach: readonly OperationReach[],
  blocks: boolean
): { reach: OperationReach; hazard: ReachHazard } | null {
  for (const reach of probeReach) {
    const hazard = reach.hazards.find((each) => each.blocking === blocks)
    if (hazard) return { reach, hazard }
  }
  return null
}

/**
 * The plate's Outside corners keep the probe off the pieces' edges and the other pieces: one the
 * model already has hit something blocks Run, one only closer than the placement margin warns.
 */
export const probeClear: RunCheckRow = {
  id: "probe-clear",
  label: "check.probeClear",
  show: ({ plate, probeReach }, t) => {
    if (!plate) return pending(t("check.waitsForPlate"))
    const hits = firstHazard(probeReach, true)
    if (hits)
      return fail(
        reachProblem(plate, hits.reach, hits.hazard, t),
        openPrepare(t)
      )
    const near = firstHazard(probeReach, false)
    if (!near) return pass()
    return {
      status: "pass",
      warning: true,
      reason: reachProblem(plate, near.reach, near.hazard, t),
      fix: openPrepare(t),
    }
  },
}

export const plateCompiles: RunCheckRow = {
  id: "program",
  label: "check.program",
  show: ({ runFailures, diagnostics }, t) => {
    const failure = runFailures.find(({ rule }) => rule.chain === PLATE_CHAIN)
    if (failure)
      return fail(failure.rule.explain(failure).problem, openPrepare(t))
    return diagnosticsResult(diagnostics.filter(isProgramDiagnostic), t)
  },
}

export const toolsAssigned: RunCheckRow = {
  id: "tools",
  label: "check.tools",
  show: ({ plate, diagnostics }, t) =>
    plate
      ? diagnosticsResult(diagnostics.filter(isToolDiagnostic), t)
      : pending(t("check.waitsForPlate")),
}

export const operationsCurrent: RunCheckRow = {
  id: "operations",
  label: "check.operations",
  show: ({ plate, diagnostics }, t) =>
    plate
      ? diagnosticsResult(diagnostics.filter(isOperationDiagnostic), t)
      : pending(t("check.waitsForPlate")),
}

/** Problems a check lists at most; its reason counts them all. */
const LISTED_ISSUES = 3

/** "2 errors, 1 warning". */
function counts(diagnostics: readonly Diagnostic[], t: JobT) {
  const errors = blocking(diagnostics).length
  const warnings = diagnostics.length - errors
  return [
    errors ? t("check.errors", { count: errors }) : null,
    warnings ? t("check.warnings", { count: warnings }) : null,
  ]
    .filter((count) => count !== null)
    .join(", ")
}

/**
 * The project's design rules, which the plate's moves and its operations' NC must keep: errors
 * fail, warnings pass with a note. The first problems are listed with what resolves them; Prepare
 * shows them all, with Show and Apply.
 */
export const designRulesMet: RunCheckRow = {
  id: "design-rules",
  label: "check.designRules",
  show: ({ plate, designRules }, t) => {
    if (!plate || !designRules) return pending(t("check.waitsForPlate"))
    const { violations } = designRules
    if (!violations.length) return pass()
    const reason = `${counts(violations, t)}.`
    const fix: RunFix = {
      kind: "design-rules",
      label: t("fix.showInPrepare"),
      plateId: plate.id,
    }
    const issues = keyDiagnostics(violations)
      .slice(0, LISTED_ISSUES)
      .map(({ key, diagnostic }) => ({
        key,
        severity: diagnostic.severity,
        problem: diagnostic.message,
        suggestion: diagnostic.suggestion,
      }))
    return blocking(violations).length
      ? { status: "fail", reason, fix, issues }
      : { status: "pass", warning: true, reason, fix, issues }
  },
}

/**
 * What Run's rules find of the plate against the connected machine, as diagnostics: the work
 * origin's and the probing operations' failures, every one but the plate chain's.
 */
export const matchesMachine: RunCheckRow = {
  id: "setup",
  label: "check.matchesMachine",
  show: ({ plate, snapshot, runFailures }, t) => {
    if (!plate) return pending(t("check.waitsForPlate"))
    if (snapshot.connection.status !== "connected")
      return pending(t("check.waitsForDevice"))
    return diagnosticsResult(
      runFailures
        .filter(({ rule }) => rule.chain !== PLATE_CHAIN)
        .map(runDiagnostic),
      t
    )
  },
}

export const programTransfers: RunCheckRow = {
  id: "transfer",
  label: "check.transfer",
  show: ({ compiled, check }, t) => {
    if (!compiles(compiled)) return pending(t("check.waitsForCompiled"))
    switch (check.status) {
      case "unavailable":
        return pending(check.reason)
      case "checking":
        return pending(t("check.checkingProgram"))
      case "rejected":
        return fail(check.error)
      case "ready": {
        const { changeCount, parts } = check.program
        const notes = [
          parts.length > 1
            ? t("check.sentParts", { count: parts.length })
            : null,
          changeCount
            ? t("check.linesAdjusted", { lines: changeCount.toLocaleString() })
            : null,
        ].filter((note) => note !== null)
        return pass(notes.length ? notes.join(" ") : undefined)
      }
    }
  },
}

export const machineReady: RunCheckRow = {
  id: "machine",
  label: "check.machine",
  show: ({ snapshot }, t) => {
    if (snapshot.connection.status !== "connected")
      return pending(t("check.waitsForDevice"))
    const run = snapshot.availability.run
    return run.allowed
      ? pass()
      : fail(run.reason ?? t("check.machineCannotStart"), openDevice(t))
  },
}

/** In the order a user resolves them: machine access, the plate, then the machine itself. */
export const RUN_CHECKLIST: readonly RunCheckRow[] = [
  deviceConnected,
  plateCompiles,
  platesClear,
  probeClear,
  toolsAssigned,
  operationsCurrent,
  designRulesMet,
  matchesMachine,
  programTransfers,
  machineReady,
]

export type RunCheck = {
  readonly id: string
  readonly label: string
  readonly result: RunCheckResult
}

export type RunChecklist = {
  readonly checks: readonly RunCheck[]
  /** Every check passes: the only condition under which Run is offered. */
  readonly ready: boolean
  /** Why Run is unavailable: the first check that does not pass. */
  readonly blocker: string | null
}

export function evaluateRunChecklist(
  context: RunContext,
  t: JobT,
  rows: readonly RunCheckRow[] = RUN_CHECKLIST
): RunChecklist {
  const checks = rows.map((row) => ({
    id: row.id,
    label: t(row.label, { defaultValue: row.label }),
    result: row.show(context, t),
  }))
  const blocked = checks.find((check) => check.result.status !== "pass")
  return {
    checks,
    ready: !blocked,
    blocker: blocked
      ? t("check.blocker", {
          label: blocked.label,
          reason: blocked.result.reason ?? t("check.notYet"),
        })
      : null,
  }
}
