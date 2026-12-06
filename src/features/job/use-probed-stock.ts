import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { toast } from "sonner"
import { useWorkspaceStore } from "@/app/workspace/workspace-context"
import { log } from "@/app/errors/log"
import { formatMillimetres } from "@/domain/geometry/millimetres"
import {
  pendingProbedCorners,
  placeProbedCorners,
  placementMessage,
} from "./probed-stock"
import type { ProbedPlacement } from "./probed-stock"
import { useJobView } from "./use-job-view"

/** The probed corners already placed, by job and operation: each is placed once. */
const placed = new Set<string>()

/** Logs a placement and shows its toast (`placementMessage`). */
function report(placement: ProbedPlacement, t: TFunction<"job">) {
  const { plateId, key } = placement.corner
  // Stryker disable next-line all -- log text and fields
  log.info("probed stock placement", { plateId, key, kind: placement.kind })
  const message = placementMessage(placement)
  if (!message) return
  const values =
    message.height === undefined
      ? {}
      : { height: formatMillimetres(Number(message.height.toFixed(3))) }
  const text = t(message.key, values)
  // Stryker disable next-line all -- the toast call; which toast is placementMessage's, tested
  toast[message.level](text, { description: message.description })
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
