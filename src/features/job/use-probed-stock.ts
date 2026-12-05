import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { toast } from "sonner"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { log } from "@/app/errors/log"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import { pendingProbedCorners, placeProbedCorners } from "./probed-stock"
import type { ProbedPlacement } from "./probed-stock"
import { useJobView } from "./use-job-view"

/** The probed corners already placed, by job and operation: each is placed once. */
const placed = new Set<string>()

// Stryker disable all -- what each placement tells the user and the log; the decisions are tested in probed-stock
function report(placement: ProbedPlacement, t: TFunction<"job">) {
  const { plateId, key, height } = placement.corner
  if (placement.kind === "gone") {
    log.warn("probed stock not placed: plate gone or on another device", {
      plateId,
    })
    return
  }
  if (placement.kind === "refused") {
    log.warn("probed stock not placed", { plateId, error: placement.error })
    toast.error(t("probe3d.stockNotPlaced"), { description: placement.error })
    return
  }
  log.info("probed stock placed", { plateId, key })
  if (height === null) toast.success(t("probe3d.stockPlacedUnmeasured"))
  else
    toast.success(
      t("probe3d.stockPlaced", {
        height: formatMillimetres(Number(height.toFixed(3))),
      })
    )
}

/**
 * Once an Outside corner of this window's job is done, whatever tab shows, its plate's stock takes
 * the place and the thickness the probe found, with the design on it, so the programs run after it
 * start from there (`plate.probedStock`). Renders nothing: mounted once in the workspace layout, it
 * alone follows the machine snapshot.
 */
export function ProbedStockPlacer() {
  const { t } = useTranslation("job")
  const workspace = useWorkspaceStore()
  const pending = pendingProbedCorners(useJobView(), placed)
  useEffect(() => {
    const placements = placeProbedCorners(
      pending,
      placed,
      () => workspace.state.plates,
      (command) => workspace.dispatch(command)
    )
    for (const placement of placements) report(placement, t)
  }, [pending, workspace, t])
  return null
}
// Stryker restore all
