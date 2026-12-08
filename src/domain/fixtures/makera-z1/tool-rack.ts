import type { ToolRack } from "../tool-rack"
import { CLEARANCE_Z } from "./wired-probe/travel"

/** An illustrative four-slot rack. Its actual installation must be measured by the user. */
export const Z1_TOOL_RACK: ToolRack = {
  slots: [
    { position: [-160, -20, -80], toolId: null },
    { position: [-130, -20, -80], toolId: null },
    { position: [-100, -20, -80], toolId: null },
    { position: [-70, -20, -80], toolId: null },
  ],
  approachHeight: -60,
  clearanceDirection: "-Y",
  safeTravelHeight: CLEARANCE_Z,
  slotSize: [20, 20, 15],
}
