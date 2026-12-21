import { useMemo, useState } from "react"
import {
  useSelectedPlate,
  useWorkspace,
} from "@/app/workspace/workspace-context"
import { useBedPicture } from "@/features/bed-photo/bed-picture"
import { cameraSurvey } from "@/domain/fixtures/makera-z1/3d-probe/camera"
import { useMachineSnapshot } from "@/platform/machine"
import type { ProbeProposal } from "@/platform/contract/probe-review"
import type { JobSubject } from "./job-view"

/** Switch the whole Job preview, checklist and runner together. Neither the
 * selected plate nor its stored operations are changed by an MCP request. */
export function useCameraSurvey(base: JobSubject | null, idle: boolean) {
  const plate = useSelectedPlate()
  const { found, shooting } = useBedPicture()
  const { connection } = useMachineSnapshot()
  const plates = useWorkspace((s) => s.plates)
  const tools = useWorkspace((s) => s.tools)
  const [pending, setPending] = useState<ProbeProposal | null>(null)
  const survey = useMemo(() => {
    const info = found?.evidence
    if (
      !idle ||
      !base ||
      shooting ||
      !found ||
      !info ||
      info.connection !== connection.id
    )
      return null
    return cameraSurvey(base.plate, plates, tools, { ...found, ...info })
  }, [idle, base, found, shooting, connection.id, plates, tools])
  const info = found?.evidence
  const anchor = plate?.setup.anchors?.anchors[0]?.machinePosition
  const discovery =
    idle &&
    !shooting &&
    info?.discovery &&
    info.connection === connection.id &&
    found?.deviceId === plate?.setup.deviceId &&
    anchor
      ? {
          ...info.discovery,
          at: info.at,
          origin: [anchor[0], anchor[1]] as [number, number],
        }
      : undefined
  return {
    discovery,
    link: info?.link,
    base,
    pending,
    setPending,
    survey,
    preview: pending?.contour ? survey : base,
  }
}
