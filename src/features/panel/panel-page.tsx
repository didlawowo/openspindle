import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { isFresh } from "@/machine/contract"
import type { AvailabilityKey, MachineCommand } from "@/machine/contract"
import { useMachineCommand, useMachineSnapshot } from "@/platform/machine"
import { DeviceJogCard } from "@/features/device/device-jog-card"
import { numberText, toolText } from "@/features/device/device-format"
import {
  commandReason,
  machineState,
  machineStateText,
} from "@/features/device/machine-controls"
import { JobProgressDetails } from "@/features/job/job-details"
import { useJobActions } from "@/features/job/job-hooks"
import { JobStatusBadge } from "@/features/job/job-status-badge"
import {
  PauseButton,
  ResumeButton,
  StopButton,
} from "@/features/job/stage-card"
import { useJobView } from "@/features/job/use-job-view"
import { panelAxes, panelJobControl } from "./panel-layout"

/**
 * The Panel: the machine's position, its job's progress and the jog pad in the size of a 4-inch
 * touch screen (480 × 320), with Pause or Resume and Stop always in reach. It shows the same
 * machine state as the rest of the app and never runs a program.
 */
export function PanelPage() {
  const { t } = useTranslation("shell")
  const { t: deviceT } = useTranslation("device")
  const snapshot = useMachineSnapshot()
  const command = useMachineCommand()
  const view = useJobView()
  const actions = useJobActions()
  const telemetry = isFresh(snapshot.telemetry, Date.now())
    ? snapshot.telemetry
    : null
  const device = snapshot.connection.device
  const state = machineState(snapshot, telemetry)
  const job = snapshot.job
  const control = panelJobControl(view.kind)

  const reason = (key: AvailabilityKey, action?: MachineCommand) =>
    commandReason(snapshot, key, action, deviceT)
  const allowed = (action: MachineCommand) =>
    !command.isPending && reason(action.type, action) === null
  const execute = (action: MachineCommand) => {
    if (!allowed(action)) return
    command.mutate(action, { onError: (error) => toast.error(error.message) })
  }

  return (
    <main className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto bg-muted p-5">
      <section
        aria-label={t("panel.region")}
        className="flex h-[320px] w-[480px] shrink-0 flex-col gap-2 overflow-hidden rounded-xl border bg-background p-2"
      >
        <Tabs defaultValue="follow" className="min-h-0 flex-1 gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate">
                {device?.name ?? deviceT("panel.notConnected")}
              </span>
              <Badge variant={state === "Alarm" ? "destructive" : "secondary"}>
                {machineStateText(state, deviceT)}
              </Badge>
            </div>
            <TabsList>
              <TabsTrigger value="follow">{t("panel.follow")}</TabsTrigger>
              <TabsTrigger value="controls">{t("panel.controls")}</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            value="follow"
            className="flex min-h-0 flex-col gap-2 overflow-auto"
          >
            <dl className="grid auto-cols-fr grid-flow-col gap-2">
              {panelAxes(telemetry).map(({ axis, value }) => (
                <Card key={axis} size="sm">
                  <CardContent>
                    <dt className="text-muted-foreground">{axis}</dt>
                    <dd className="font-numeric text-2xl">
                      {numberText(value, 2)}
                    </dd>
                  </CardContent>
                </Card>
              ))}
            </dl>
            {job && view.kind !== "idle" && (
              <Card size="sm">
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{job.name}</span>
                    <JobStatusBadge view={view} />
                  </div>
                  <JobProgressDetails job={job} subject={null} />
                </CardContent>
              </Card>
            )}
            <p className="text-muted-foreground">
              {t("panel.tool")}{" "}
              <span className="font-numeric text-foreground">
                {toolText(telemetry?.tool)}
              </span>
              {telemetry?.requestedTool != null && (
                <>
                  {" · "}
                  {t("panel.requestedTool")}{" "}
                  <span className="font-numeric text-foreground">
                    {toolText(telemetry.requestedTool)}
                  </span>
                </>
              )}
            </p>
          </TabsContent>
          <TabsContent value="controls" className="min-h-0 overflow-auto">
            <DeviceJogCard
              limits={snapshot.limits}
              reason={reason}
              allowed={allowed}
              execute={execute}
            />
          </TabsContent>
        </Tabs>
        <div className="flex shrink-0 justify-end gap-2">
          {control === "pause" && <PauseButton action={actions.pause} />}
          {control === "resume" && <ResumeButton action={actions.resume} />}
          <StopButton action={actions.stop} />
        </div>
      </section>
    </main>
  )
}
