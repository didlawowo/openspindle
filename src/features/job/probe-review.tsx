import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  useSelectedPlate,
  useWorkspace,
} from "@/app/workspace/workspace-context"
import { fingerprint } from "@/lib/fingerprint"
import {
  cornerPlan,
  reviewable,
} from "@/domain/fixtures/makera-z1/3d-probe/review"
import { isSimulator } from "@/machine/contract"
import { usePhotographBed } from "@/features/bed-photo/use-photograph-bed"
import { useHost } from "@/platform/host-context"
import { useMachineSnapshot, useReadSwitches } from "@/platform/machine"
import { FRESH, REVIEW_MS } from "@/platform/contract/probe-review"
import type { ProbeStatus } from "@/platform/contract/probe-review"
import type { useCameraSurvey } from "./use-camera-survey"
import type { JobView } from "./job-view"
import type { RunChecklist } from "./run-checklist"

/** No command can originate in the polling loop. A proposal only adds
 * restrictions to the existing Job button and associates a result ID. */
export function useProbeReview(
  camera: ReturnType<typeof useCameraSurvey>,
  view: JobView,
  checks: RunChecklist,
  keep: boolean
) {
  const { t } = useTranslation("job")
  const host = useHost()
  const photo = usePhotographBed()
  const snapshot = useMachineSnapshot()
  const read = useReadSwitches()
  const plates = useWorkspace((s) => s.plates)
  const tools = useWorkspace((s) => s.tools)
  const [epoch, rotate] = useState(0)
  const { pending, setPending, base: subject, survey } = camera
  const [signal, setSignal] = useState<{ id: string; at: number } | null>(null)
  const [confirmed, confirm] = useState<string | null>(null)
  const [enabled, enable] = useState(false)
  const [shared, share] = useState("")
  const [failed, setFailed] = useState(false)
  const consumed = useRef<string | null>(null)
  const syncTime = useRef(0)
  const selected = useSelectedPlate()
  const plate = subject?.plate ?? selected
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
  const setup = fingerprint(JSON.stringify([frame, program, plate?.id]))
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
    [plan, frame, connection, position, healthy, epoch, keep, survey]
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
  function freshCamera() {
    const age = Date.now() - (survey?.report.at ?? 0)
    return !!survey && age >= 0 && age < REVIEW_MS
  }
  const simulator =
    !!snapshot.connection.device && isSimulator(snapshot.connection.device)
  function canPhotograph() {
    return !!(
      plate &&
      idle &&
      !keep &&
      !photo.reason &&
      !photo.shooting &&
      reviewable(snapshot, plate, Date.now(), simulator)
    )
  }
  function eligible() {
    return !!(
      plate &&
      plan &&
      idle &&
      !keep &&
      (!pending?.contour || freshCamera()) &&
      checks.ready &&
      !checks.checks.some((c) => c.result.warning) &&
      (!simulator || !pending || pending.photo || pending.contour) &&
      !photo.shooting &&
      reviewable(snapshot, plate, Date.now(), simulator)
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
      pendingId: pending?.id,
      checking: pending?.calibration,
      ...(camera.discovery && camera.link?.setup === setup && !pending
        ? { photoLink: { id: camera.link.id, token: camera.link.token } }
        : {}),
      photoAvailable: canPhotograph(),
      ...(!pending && canPhotograph() && state === "blocked"
        ? { photoToken: token }
        : {}),
      ...(camera.discovery &&
      !pending &&
      plate &&
      reviewable(snapshot, plate, Date.now(), simulator) &&
      Date.now() >= camera.discovery.at &&
      Date.now() - camera.discovery.at < REVIEW_MS
        ? { discovery: camera.discovery }
        : {}),
      ...(simulator ? { simulator: true as const } : {}),
      ...(state === "reviewable" && survey && freshCamera()
        ? { camera: survey.report }
        : {}),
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
        if (
          (status.offer || status.photoToken || status.discovery) &&
          Date.now() - status.at > FRESH
        ) {
          status.state = "blocked"
          status.reason = "Refresh controller status"
          status.offer = null
          delete status.photoToken
          delete status.discovery
          delete status.camera
          status.photoAvailable = false
        }
        const reply = await host.probe.sync({ ...status, at: Date.now() })
        if (closed || !reply.enabled) return
        enable(true)
        syncTime.current = Date.now()
        setFailed(false)
        if (
          reply.proposal &&
          reply.proposal.token ===
            (current.current.offer?.token ??
              (reply.proposal.photo && !reply.proposal.contour
                ? current.current.photoToken
                : undefined))
        ) {
          const incoming = reply.proposal
          if (consumed.current !== incoming.id)
            setPending((old) => old ?? incoming)
        }
      } catch {
        if (closed) return
        if (current.current.pendingId) rotate((n) => n + 1)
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
      proposal.photo ||
      (proposal.calibration && Date.now() >= proposal.calibration.expires) ||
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
    return {
      id: proposal.id,
      connection,
      frame,
      contour: proposal.contour,
      calibration: proposal.calibration,
    }
  }
  const latest = useRef<typeof pending>(null)
  useEffect(() => {
    latest.current = (proposal?.photo ? canPhotograph() && !failed : ready())
      ? proposal
      : null
    return () => {
      latest.current = null
    }
  })
  async function verify() {
    if (!proposal?.calibration || !ready()) return false
    const status = current.current
    if (status.checking?.digest !== proposal.calibration.digest) return false
    try {
      const reply = await host.probe.sync({
        ...status,
        claim: true,
        at: Date.now(),
      })
      return reply.enabled && latest.current === proposal && ready()
    } catch {
      rotate((n) => n + 1)
      setFailed(true)
      return false
    }
  }
  async function startPhoto() {
    if (!proposal?.photo || current.current.pendingId !== proposal.id) return
    const link = { id: proposal.id, token: proposal.token, setup }
    try {
      const reply = await host.probe.sync({
        ...current.current,
        claim: true,
        at: Date.now(),
      })
      if (
        !reply.enabled ||
        latest.current !== proposal ||
        !canPhotograph() ||
        Date.now() - proposal.at >= REVIEW_MS ||
        Date.now() - syncTime.current >= FRESH
      )
        return
      await photo.capture(link)
    } catch {
      setFailed(true)
    } finally {
      dismiss()
    }
  }
  function inspect() {
    if (!proposal || !eligible()) return
    confirm(null)
    setSignal(null)
    read.mutate(undefined, {
      onSuccess: (value) => {
        if (value.probe !== false) {
          if (proposal.calibration) rotate((n) => n + 1)
          toast.error(t("supervision.triggered"))
          return
        }
        setSignal({ id: proposal.id, at: value.at })
      },
      onError: (e) => toast.error(e.message),
    })
  }
  function dismiss() {
    consumed.current = pending?.id ?? null
    rotate((n) => n + 1)
    setPending(null)
  }
  const panel = pending ? (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {t("supervision.title")} · {pending.id.slice(0, 8)}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {pending.photo ? (
          <>
            <p role="alert">{t("supervision.photo")}</p>
            <Button
              variant="outline"
              disabled={
                !photo.shooting && (!proposal || !canPhotograph() || failed)
              }
              onClick={() => {
                if (photo.shooting) {
                  photo.run()
                  return
                }
                if (
                  !proposal ||
                  !canPhotograph() ||
                  failed ||
                  consumed.current === proposal.id ||
                  Date.now() - proposal.at >= REVIEW_MS ||
                  Date.now() - syncTime.current >= FRESH
                )
                  return
                consumed.current = proposal.id
                void startPhoto()
              }}
            >
              {photo.shooting
                ? t("supervision.stopPhoto")
                : t("supervision.takePhoto")}
            </Button>
          </>
        ) : (
          <>
            {pending.contour && <p role="alert">{t("supervision.contour")}</p>}
            <p>{t("supervision.warning")}</p>
            {pending.calibration && (
              <p className="font-numeric">
                ØX {pending.calibration.x.diameter.toFixed(3)} mm · ØY{" "}
                {pending.calibration.y.diameter.toFixed(3)} mm ·{" "}
                {pending.calibration.orientation}°
              </p>
            )}
            {proposal && plan ? (
              <>
                {(pending.contour ? survey?.report.plans : [plan])?.map(
                  (step) => (
                    <p key={step.corner} className="font-numeric">
                      {t("supervision.geometry", {
                        corner: step.corner,
                        x: step.start[0],
                        y: step.start[1],
                        dx: step.distance[0],
                        dy: step.distance[1],
                        z: step.depth,
                      })}
                    </p>
                  )
                )}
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
          </>
        )}
        <Button variant="ghost" disabled={photo.shooting} onClick={dismiss}>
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
                .grid({
                  run,
                  source,
                  grid,
                  discovery: ended.session?.discovery,
                })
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
    discovery: () =>
      enabled &&
      !failed &&
      current.current.discovery &&
      Date.now() - current.current.discovery.at < REVIEW_MS &&
      Date.now() - current.current.at < FRESH
        ? current.current.discovery
        : undefined,
    panel: exportPanel ?? panel,
    requested: !!pending,
    verify: pending?.calibration ? verify : null,
    consume,
    reason: pending && !ready() ? t("supervision.blocked") : null,
    failed,
  }
}
