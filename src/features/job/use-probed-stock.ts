import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { log } from "@/app/errors/log"
import { probedCorners, probedStockCommand } from "./probed-stock"
import { runStages } from "./run-stages"
import type { JobSubject, JobView } from "./job-view"

/** The probed corners already placed, by job and operation: each is placed once. */
const placed = new Set<string>()

/**
 * Once an Outside corner of this window's job is done, its plate's stock takes the place and the
 * thickness the probe found, with the design on it, so the programs run after it start from
 * there (`plate.probedStock`).
 */
export function useProbedStock(view: JobView, subject: JobSubject | null) {
  const { t } = useTranslation("job")
  const workspace = useWorkspaceStore()
  const jobId = view.kind !== "idle" && view.session ? view.job.id : null
  const { operations } = runStages(view, subject)
  const next =
    jobId && subject && operations
      ? probedCorners(jobId, operations, subject, placed).at(0)
      : undefined
  useEffect(() => {
    if (!next || placed.has(next.key)) return
    placed.add(next.key)
    const command = probedStockCommand(workspace.state.plates, next)
    if (!command) {
      log.warn("probed stock not placed: plate gone or on another device", {
        plateId: next.plateId,
      })
      return
    }
    const result = workspace.dispatch(command)
    if (result.ok) {
      log.info("probed stock placed", { plateId: next.plateId, key: next.key })
      toast.success(t("probe3d.stockPlaced"))
      return
    }
    log.warn("probed stock not placed", {
      plateId: next.plateId,
      error: result.error,
    })
    toast.error(t("probe3d.stockNotPlaced"), { description: result.error })
  }, [next, workspace, t])
}
