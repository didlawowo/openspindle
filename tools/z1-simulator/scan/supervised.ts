/** Separate entry point. The only write toward Job is an opaque request ID. */
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { McpServer } from "@modelcontextprotocol/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { z } from "zod"
import {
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
      "Estimate a rectangular exterior wireframe from four separate supervised corners. Visualization only.",
    inputSchema: z.strictObject({ ids: z.array(z.uuid()).length(4) }),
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
await server.connect(new StdioServerTransport())
