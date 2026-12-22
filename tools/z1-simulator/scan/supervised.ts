import { scanBed } from "./scan-bed.ts"
import { preview } from "./exploration.ts"
import { detectGrid } from "./grid.ts"
/** Separate entry point. The only write toward Job is an opaque request ID. */
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { McpServer } from "@modelcontextprotocol/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { z } from "zod"
import {
  readGrid,
  readStatus,
  requestReview,
  readReceipt,
} from "../../../electron/main/probe-files.ts"
import { envelope } from "./envelope.ts"

const server = new McpServer({
  name: "openspindle-supervised",
  version: "1.0.0",
})
function answer(fn: () => object, message: string) {
  try {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            units: "mm",
            motionAuthorized: false,
            ...fn(),
          }),
        },
      ],
    }
  } catch {
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
    }
  }
}
server.registerTool(
  "scan_bed",
  {
    description:
      "Request a moving bed photo if needed and a calibrated exterior scan of the selected rectangular blank. Each stage requires a separate local start. Requires local signal check, review and Run. Four native corner cycles reset work XYZ four times. Supply an existing id to read only. Never retry a missing receipt or switch to another cycle.",
    inputSchema: z.strictObject({
      id: z.uuid().optional(),
      waitSeconds: z.int().min(0).max(600).default(300),
    }),
  },
  async ({ id, waitSeconds }, { mcpReq }) => {
    try {
      const result = await scanBed(id, waitSeconds, mcpReq.signal)
      return answer(() => result, "Invalid scan response")
    } catch {
      const text = "Inspect Job and local calibration. Do not retry."
      return { isError: true, content: [{ type: "text" as const, text }] }
    }
  }
)
server.registerTool(
  "probe_status",
  {
    description:
      "Inspect the current local Job offer. Never authorizes motion.",
    inputSchema: z.strictObject({}),
  },
  () =>
    answer(
      readStatus,
      "No fresh local Job view. Check the private directory and Job tab."
    )
)
server.registerTool(
  "preview_exploration",
  {
    description:
      "Read-only virtual bench preview of first surface checks for a fresh camera observation. Assumes 0–10 mm stock and synthetic tool geometry. Not machine positions or a clearance check. Never transfer to the controller.",
    inputSchema: z.strictObject({}),
  },
  () =>
    answer(() => {
      const s = readStatus()
      if (!s.discovery || (s.state !== "blocked" && s.state !== "reviewable"))
        throw Error()
      return {
        at: s.discovery.at,
        mode: "simulation-only",
        ...preview(s.discovery),
      }
    }, "Missing or invalid observation. Inspect Job.")
)
server.registerTool(
  "explore_bed",
  {
    description:
      "Read fresh projected XY boxes of unknown blanks, contrasting interior regions and possible obstacles. IDs apply only to this capture. No dimensions required. Depth, clearance and material are unknown. Never use as motion targets.",
    inputSchema: z.strictObject({}),
  },
  () =>
    answer(() => {
      const s = readStatus()
      if (!s.discovery) throw Error()
      const { at, blanks, obstacles } = s.discovery
      return {
        at,
        blanks,
        obstacles,
        source: s.simulator ? "simulator" : "controller",
        frame: "bed plane projection",
        depth: null,
      }
    }, "No fresh observation. Inspect Job and request a supervised photo if available.")
)
server.registerTool(
  "request_corner_review",
  {
    description:
      "Ask the operator to review the displayed six-contact outside corner and XYZ work origin change. Never starts a cycle. Do not retry.",
    inputSchema: z.strictObject({ token: z.uuid() }),
  },
  ({ token }) =>
    answer(
      () => ({ ...requestReview(token), state: "requested" }),
      "Blocked, expired or already requested. Consult operator."
    )
)
server.registerTool(
  "request_bed_photo",
  {
    description:
      "Use photoToken or offer.token to request local approval of a moving bed photo sequence. The operator checks clearance and starts in Job. Read explore_bed afterwards. Do not retry.",
    inputSchema: z.strictObject({ token: z.uuid() }),
  },
  ({ token }) =>
    answer(
      () => ({ ...requestReview(token, "photo"), state: "requested" }),
      "No fresh photo offer. Ask the operator to inspect Job."
    )
)
server.registerTool(
  "request_camera_survey",
  {
    description:
      "Request local review of four camera-checked exterior corners (24 contacts, four work XYZ resets) on the selected blank. Requires a fresh camera offer and bound local calibration. Never starts motion or retries.",
    inputSchema: z.strictObject({ token: z.uuid() }),
  },
  ({ token }) =>
    answer(
      () => ({ ...requestReview(token, "contour"), state: "requested" }),
      "Missing fresh camera offer or request already made. Ask the operator to inspect Job."
    )
)
server.registerTool(
  "probe_result",
  {
    description:
      "Read one Job record. Raw points in machine coordinates, measured XY in bed coordinates. Null measurement cannot be used.",
    inputSchema: z.strictObject({ id: z.uuid() }),
  },
  ({ id }) =>
    answer(
      () => readReceipt(id),
      "No verified record available. Do not repeat the cycle."
    )
)
server.registerTool(
  "reconstruct_stock",
  {
    description:
      "Estimate a rectangular exterior wireframe from one camera survey id or four separate supervised corners. Visualization only.",
    inputSchema: z.strictObject({
      ids: z.union([z.array(z.uuid()).length(4), z.array(z.uuid()).length(1)]),
    }),
  },
  ({ ids }) =>
    answer(() => {
      const { extras, glb } = envelope(ids.map(readReceipt))
      const path = join(
        mkdtempSync(join(tmpdir(), "openspindle-envelope-")),
        "envelope.glb"
      )
      writeFileSync(path, glb, { flag: "wx", mode: 0o600 })
      return { ...extras, path }
    }, "Missing or inconsistent records, or export unavailable. Inspect the surveys.")
)
server.registerTool(
  "detect_stock",
  {
    description:
      "Detect multiple blanks, through openings and blind pockets on an operator-shared completed height grid. Returns one estimated GLB, stock IDs, cavity depths and optional camera matches in capture order. Null means unmatched. Never requests motion. Visualization only.",
    inputSchema: z.strictObject({ run: z.uuid() }),
  },
  ({ run }) =>
    answer(() => {
      const { glb, ...result } = detectGrid(readGrid(run))
      if (!glb) return { ...result, path: null }
      const path = join(
        mkdtempSync(join(tmpdir(), "openspindle-grid-")),
        "stocks.glb"
      )
      writeFileSync(path, glb, { flag: "wx", mode: 0o600 })
      return { ...result, path }
    }, "No usable shared grid. Check the run, support reference and square 2.5 or 5 mm spacing. Do not retry probing.")
)
await server.connect(new StdioServerTransport())
