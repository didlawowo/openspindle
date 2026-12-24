import workshop from "./workshop-camera.json" with { type: "json" }
import { Discovery } from "../../../src/platform/contract/probe-review.ts"
/** Simulator-only stdio entry point. No serial, network, firmware or G-code interface. */
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { McpServer } from "@modelcontextprotocol/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { z } from "zod"
import { session } from "./session.ts"
import { field } from "./bench.ts"

const scene = z
  .enum(["pair", "shifted", "empty", "workshop"])
  .parse(process.argv[2] ?? "pair")
const fault = z
  .enum(["alarm", "missing", "drift"])
  .optional()
  .parse(process.argv[3])
const sim = session(scene, fault)
const server = new McpServer({ name: "openspindle-sim", version: "1.0.0" })
const coordinate = z.number().min(field.min).max(field.max)
function reply(value: object, error = false) {
  return {
    isError: error,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          source: "simulation",
          motionAuthorized: false,
          units: "mm",
          ...value,
        }),
      },
    ],
  }
}
server.registerTool(
  "scan_bed",
  {
    description:
      "One virtual scan. The workshop uses its simulated camera and paired contacts. Other scenes use the simulation raster. Never connects to hardware.",
    inputSchema: z.strictObject({}),
  },
  () => {
    const scan = () => {
      if (scene === "workshop") return sim.capture(Discovery.parse(workshop))
      const grid = { left: 10, front: 10, pitch: 5, columns: 32, rows: 32 }
      const result = sim.scan(grid)
      return { ...result.summary, glb: result.glb, samples: result.samples }
    }
    const { glb, samples, ...result } = scan()
    const dir = mkdtempSync(join(tmpdir(), "openspindle-bed-"))
    const path = glb ? join(dir, "bed.glb") : null
    if (glb && path) writeFileSync(path, glb, { flag: "wx", mode: 0o600 })
    return reply(
      { ...result, path, observations: samples.length },
      result.status === "stopped"
    )
  }
)
server.registerTool(
  "probe_status",
  {
    description:
      "Virtual bed XY bounds, remaining sample budget and latched faults. No hardware connection.",
    inputSchema: z.strictObject({}),
  },
  () => reply({ ...sim.status(), field })
)
server.registerTool(
  "probe_point",
  {
    description:
      "Simulate one vertical touch at bed X,Y in mm. Returns height over the reference support or an exclusion.",
    inputSchema: z.strictObject({ x: coordinate, y: coordinate }),
  },
  ({ x, y }) => {
    const sample = sim.point(x, y)
    return reply({ sample, ...sim.status() }, sample.kind === "fault")
  }
)
server.registerTool(
  "explore_capture",
  {
    description:
      "Fresh simulator only. Replay a simulated camera discovery against the matching hidden virtual bench. Two top checks per candidate before adaptive interior sampling. Omit discovery on workshop for the recorded virtual camera input. GLB is approximate and omits unresolved blanks. No hardware connection.",
    inputSchema: z.strictObject({ discovery: Discovery.optional() }),
  },
  ({ discovery }) => {
    if (!discovery && scene !== "workshop")
      return reply({ reason: "Missing simulated camera discovery" }, true)
    const { glb, ...result } = sim.capture(
      discovery ?? Discovery.parse(workshop)
    )
    const model = glb
      ? join(
          mkdtempSync(join(tmpdir(), "openspindle-preview-")),
          "projected.glb"
        )
      : null
    if (glb && model) writeFileSync(model, glb, { flag: "wx", mode: 0o600 })
    return reply({ ...result, model }, result.status === "stopped")
  }
)
server.registerTool(
  "scan_stock",
  {
    description:
      "Simulate a raster of vertical touches. Detect all stocks, through openings and blind pockets per stock. Returns estimated bounds, depths, JSON evidence and local GLB path. Omit arguments for a 5 mm survey. Use 2.5 mm for finer sampling. Region edges in 0.5 mm increments, span divisible by pitch. Unknown cells are excluded. Never use as machining clearance.",
    inputSchema: z.strictObject({
      left: coordinate.default(10),
      front: coordinate.default(10),
      right: coordinate.default(170),
      back: coordinate.default(170),
      pitch: z.union([z.literal(5), z.literal(2.5)]).default(5),
    }),
  },
  ({ left, front, right, back, pitch }) => {
    const grid = {
      left,
      front,
      pitch,
      columns: (right - left) / pitch,
      rows: (back - front) / pitch,
    }
    const result = sim.scan(grid)
    const dir = mkdtempSync(join(tmpdir(), "openspindle-sim-"))
    const evidence = join(dir, "survey.json")
    const model = result.glb ? join(dir, "stock.glb") : null
    const report = {
      source: "simulation",
      motionAuthorized: false,
      units: "mm",
      frame: "support",
      grid,
      summary: result.summary,
      samples: result.samples,
    }
    writeFileSync(evidence, JSON.stringify(report), { flag: "wx" })
    if (model && result.glb) writeFileSync(model, result.glb, { flag: "wx" })
    return reply(
      { ...result.summary, evidence, model },
      result.summary.status === "stopped"
    )
  }
)
await server.connect(new StdioServerTransport())
