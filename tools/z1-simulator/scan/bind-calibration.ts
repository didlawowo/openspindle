import { readFileSync } from "node:fs"
import { bindCalibration } from "../../../electron/main/probe-files.ts"

const file = process.argv[2]
if (!file) throw Error("Provide a local reference measurement JSON file")
const result = bindCalibration(JSON.parse(readFileSync(file, "utf8")))
console.log(JSON.stringify(result))
