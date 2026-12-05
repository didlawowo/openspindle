import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { log } from "@/app/errors/log"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { pendingProbedCorners, probedStockCommand } from "./probed-stock"
import { useJobView } from "./use-job-view"

/** The probed corners already placed, by job and operation: each is placed once. */
const placed = new Set<string>()

/**
 * Once an Outside corner of this window's job is done, whatever tab shows, its plate's stock takes
 * the place and the thickness the probe found, with the design on it, so the programs run after it
 * start from there (`plate.probedStock`).
 */
export function useProbedStock() {
  const { t } = useTranslation("job")
  const workspace = useWorkspaceStore()
  const view = useJobView()
  const pending = pendingProbedCorners(view, placed)
  useEffect(() => {
    for (const next of pending) {
      if (placed.has(next.key)) continue
      placed.add(next.key)
      const command = probedStockCommand(workspace.state.plates, next)
      if (!command) {
        log.warn("probed stock not placed: plate gone or on another device", {
          plateId: next.plateId,
        })
        continue
      }
      const result = workspace.dispatch(command)
      if (!result.ok) {
        log.warn("probed stock not placed", {
          plateId: next.plateId,
          error: result.error,
        })
        toast.error(t("probe3d.stockNotPlaced"), { description: result.error })
        continue
      }
      log.info("probed stock placed", { plateId: next.plateId, key: next.key })
      if (next.height === null)
        toast.success(t("probe3d.stockPlacedUnmeasured"))
      else
        toast.success(
          t("probe3d.stockPlaced", {
            height: formatMillimetres(Number(next.height.toFixed(3))),
          })
        )
    }
  }, [pending, workspace, t])
}
