/** Offline report only. No simulator server, machine client, network or file writes. */
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import tailwind from "@tailwindcss/vite"
import { build } from "vite"
import { scan } from "../../../src/domain/probing/tasks/scan/plan.ts"
import { sensor, surfaceError } from "./contact.ts"
import { examples } from "./scenes.ts"
import type { Scene } from "./scenes.ts"

function replay(scene: Scene) {
  const { title, description, hypothesis, solids, fault } = scene
  const { profile, references } = hypothesis
  const observe = profile
    ? sensor(profile, solids, fault)
    : () => {
        throw new Error("Unverified profile")
      }
  const result = scan(hypothesis, observe)
  const errors = result.events.map((e) =>
    e.contact ? surfaceError(e.contact, solids) : null
  )
  return { title, description, profile, references, solids, ...result, errors }
}
export type Recording = ReturnType<typeof replay>

export async function report(extra: Scene[] = []) {
  const data = JSON.stringify([...examples(), ...extra].map(replay)).replaceAll(
    "<",
    "\\u003c"
  )
  const output = await build({
    configFile: false,
    publicDir: false,
    logLevel: "silent",
    plugins: [tailwind()],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(
          new URL("../../scan-report/view.tsx", import.meta.url)
        ),
        name: "Replay",
        formats: ["iife"],
      },
    },
  })
  const files = (Array.isArray(output) ? output : [output]).flatMap((b) =>
    "output" in b ? b.output : []
  )
  const css = files.find(
    (f) => f.type === "asset" && f.fileName.endsWith(".css")
  )
  const js = files.find((f) => f.type === "chunk")
  if (!js || css?.type !== "asset") throw new Error("Incomplete report bundle")
  return `<!doctype html><html lang="fr" class="dark"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>OpenSpindle · Rejeu du palpage</title><style>${css.source}</style>
  <div id="root"></div><script type="application/json" id="data">${data}</script>
  <script>${js.code.replaceAll(/<\/script/gi, "<\\/script")}</script></html>`
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.stdout.write(await report())
}
