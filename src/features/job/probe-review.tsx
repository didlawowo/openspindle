import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useWorkspace } from "@/app/workspace/workspace-context"
import { fingerprint } from "@/lib/fingerprint"
import {
  cornerPlan,
  reviewable,
} from "@/domain/fixtures/makera-z1/3d-probe/review"
import { useHost } from "@/platform/host-context"
import { useMachineSnapshot, useReadSwitches } from "@/platform/machine"
import { FRESH, REVIEW_MS } from "@/platform/contract/probe-review"
import type {
  ProbeStatus,
  ProbeProposal,
} from "@/platform/contract/probe-review"
import type { JobSubject, JobView } from "./job-view"
import type { RunChecklist } from "./run-checklist"

/** No command can originate in the polling loop. A proposal only adds
 * restrictions to the existing Job button and associates a result ID. */
export function useProbeReview(
  subject: JobSubject | null,
  view: JobView,
  checks: RunChecklist,
  keep: boolean
) {
  const { t } = useTranslation("job")
  const host = useHost()
  const snapshot = useMachineSnapshot()
  const read = useReadSwitches()
  const plates = useWorkspace((s) => s.plates)
  const tools = useWorkspace((s) => s.tools)
  const [epoch, rotate] = useState(0)
  const [pending, setPending] = useState<ProbeProposal | null>(null)
  const [signal, setSignal] = useState<{ id: string; at: number } | null>(null)
  const [confirmed, confirm] = useState<string | null>(null)
  const [enabled, enable] = useState(false)
  const [shared, share] = useState("")
  const [failed, setFailed] = useState(false)
  const consumed = useRef<string | null>(null)
  const syncTime = useRef(0)
  const plate = subject?.plate
  const program = subject?.compiled.program.source
  const connection = snapshot.connection.id
  const idle = view.kind === "idle"
  const plan = useMemo(
    () =>
      idle && plate && program
        ? cornerPlan(plate, plates, tools, program)
        : null,
    [idle, plate, plates, tools, program]
  )
  const frame = useMemo(
    () =>
      fingerprint(
        JSON.stringify(
          plates.map((p) => [
            p.id,
            p.setup.anchors?.anchors,
            p.setup.bedSetupId,
            p.setup.stockAnchor,
            p.setup.stock,
            p.setup.fixtures,
          ])
        )
      ),
    [plates]
  )
  const position = JSON.stringify([
    snapshot.telemetry?.machine,
    snapshot.telemetry?.workOrigin,
    snapshot.telemetry?.tool,
    snapshot.telemetry?.toolOffset,
  ])
  const healthy =
    snapshot.telemetry?.state === "Idle" &&
    !snapshot.lockout &&
    snapshot.telemetry.estop === false &&
    snapshot.telemetry.spindleOn === false &&
    snapshot.telemetry.spindleRpm === 0 &&
    snapshot.telemetry.laserMode === false &&
    !snapshot.telemetry.alarm
  const token = useMemo(
    () => crypto.randomUUID(),
    [plan, frame, connection, position, healthy, epoch, keep]
  )
  const current = useRef<ProbeStatus>({
    at: 0,
    state: "offline",
    offer: null,
    reason: "",
    motionAuthorized: false,
  })
  const [clock, tick] = useState(Date.now)
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(timer)
  }, [pending])
  const proposal =
    pending?.token === token && clock - pending.at < REVIEW_MS ? pending : null
  function eligible() {
    return !!(
      plate &&
      plan &&
      idle &&
      !keep &&
      checks.ready &&
      !checks.checks.some((c) => c.result.warning) &&
      reviewable(snapshot, plate, Date.now())
    )
  }
  useEffect(() => {
    let state: ProbeStatus["state"] = "blocked"
    if (!connection) state = "offline"
    else if (!idle) state = view.kind === "ended" ? "ended" : "running"
    else if (eligible() && !pending) state = "reviewable"
    let reason = ""
    if (state === "blocked") {
      reason = "Check controller, probe, anchors and Job checklist"
      if (!plan)
        reason =
          "Select a single anchored outside corner on a clear rectangular blank"
      if (keep) reason = "A tool setter reading is required"
    }
    current.current = {
      at: Date.now(),
      state,
      reason,
      offer: plan && state === "reviewable" ? { token, ...plan } : null,
      motionAuthorized: false,
    }
  })
  useEffect(() => {
    let closed = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const status = current.current
        if (status.offer && Date.now() - status.at > FRESH) {
          status.state = "blocked"
          status.reason = "Refresh controller status"
          status.offer = null
        }
        const reply = await host.probe.sync({ ...status, at: Date.now() })
        if (closed || !reply.enabled) return
        enable(true)
        syncTime.current = Date.now()
        setFailed(false)
        if (
          reply.proposal &&
          reply.proposal.token === current.current.offer?.token
        ) {
          const incoming = reply.proposal
          if (consumed.current !== incoming.id)
            setPending((old) => old ?? incoming)
        }
      } catch {
        if (closed) return
        setFailed(true)
        confirm(null)
        setSignal(null)
        syncTime.current = 0
      }
      timer = setTimeout(() => void poll(), 800)
    }
    void poll()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [host])
  function ready() {
    if (
      !proposal ||
      !eligible() ||
      failed ||
      confirmed !== proposal.id ||
      signal?.id !== proposal.id ||
      consumed.current === proposal.id
    )
      return false
    const now = Date.now()
    return (
      now >= proposal.at &&
      now - proposal.at < REVIEW_MS &&
      now >= syncTime.current &&
      now - syncTime.current < FRESH &&
      now >= signal.at &&
      now - signal.at < 30000
    )
  }
  function consume() {
    if (!proposal || !connection || !ready()) return null
    consumed.current = proposal.id
    setPending(null)
    rotate((n) => n + 1)
    return { id: proposal.id, connection, frame }
  }
  function inspect() {
    if (!proposal || !eligible()) return
    confirm(null)
    setSignal(null)
    read.mutate(undefined, {
      onSuccess: (value) => {
        if (value.probe !== false) {
          toast.error(t("supervision.triggered"))
          return
        }
        setSignal({ id: proposal.id, at: value.at })
      },
      onError: (e) => toast.error(e.message),
    })
  }
  const panel = pending ? (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {t("supervision.title")} · {pending.id.slice(0, 8)}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <p>{t("supervision.warning")}</p>
        {proposal && plan ? (
          <>
            <p className="font-numeric">
              {t("supervision.geometry", {
                corner: plan.corner,
                x: plan.start[0],
                y: plan.start[1],
                dx: plan.distance[0],
                dy: plan.distance[1],
                z: plan.depth,
              })}
            </p>
            <Button
              variant="outline"
              disabled={
                !eligible() ||
                !snapshot.availability.readSwitches.allowed ||
                read.isPending
              }
              onClick={inspect}
            >
              {t("supervision.read")}
            </Button>
            <Button
              variant="outline"
              disabled={
                signal?.id !== proposal.id ||
                clock - signal.at >= 30000 ||
                !eligible() ||
                confirmed === proposal.id
              }
              onClick={() => confirm(proposal.id)}
            >
              {t("supervision.confirm")}
            </Button>
          </>
        ) : (
          <p>{t("supervision.blocked")}</p>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            consumed.current = pending.id
            rotate((n) => n + 1)
            setPending(null)
          }}
        >
          {t("supervision.reject")}
        </Button>
      </CardContent>
    </Card>
  ) : null
  const ended =
    enabled &&
    view.kind === "ended" &&
    view.outcome === "completed" &&
    !view.job.error &&
    !view.job.faults.length &&
    view.session?.runId === view.job.id
      ? view
      : null
  const grids = ended?.job.measurements.filter((m) => m.kind === "grid") ?? []
  const grid = grids.length === 1 ? grids[0] : null
  const source = ended?.session?.surveySource
  const run = ended?.job.id
  const exportPanel =
    run &&
    source &&
    source !== "unknown" &&
    grid?.status === "completed" &&
    grid.rows * grid.columns <= 10000 &&
    grid.heights.every((row) => row.every((h) => h !== null)) ? (
      <Card size="sm">
        <CardContent className="flex flex-col gap-2">
          <p>{t("supervision.reference")}</p>
          <Button
            variant="outline"
            onClick={() =>
              void host.probe
                .grid({ run, source, grid })
                .then(() => share(run))
                .catch(() => toast.error(t("supervision.failed")))
            }
          >
            {t("supervision.share")}
          </Button>
          {shared === run && (
            <code className="break-all select-all">{run}</code>
          )}
        </CardContent>
      </Card>
    ) : null
  return {
    panel: exportPanel ?? panel,
    requested: !!pending,
    consume,
    reason: pending && !ready() ? t("supervision.blocked") : null,
    failed,
  }
}
