import { MakeraMeasurements } from "../../../src/machine/firmware/makera/measurements.ts"
import type { Telemetry } from "../../../src/machine/contract/index.ts"
import { changeTool, originRoutine } from "../automation.ts"
import type { AutomationMachine } from "../automation.ts"

/** Offline replay of the four compiled starts and native scripts. No transport.
 * Model operator confirmation of each manual change and the tool number report. */
export function simulateCorners(
  program: string,
  stock: { min: [number, number]; max: [number, number] },
  surface: number
) {
  const parser = new MakeraMeasurements()
  const machine: AutomationMachine = {
    mpos: [0, 0, -3],
    offset: [0, 0, 0],
    tool: 9999,
    lengths: { measured: null, reference: null, offset: 0 },
    compensation: null,
    surfaceAt: () => surface,
  }
  let at = 1000
  const read = (text: string) =>
    parser.read(text, { requestedTool: 9999 } as Telemetry, at++)
  const codes = program.split("\n").filter((s) => s.startsWith("M480."))
  const starts = [...program.matchAll(/^G53 G0 X([-0-9.]+) Y([-0-9.]+)$/gm)]
  if (starts.length !== 4 || codes.length !== 4)
    throw Error("Expected four compiled corners")
  for (const [i, code] of codes.entries()) {
    const [, x, y] = starts[i]
    for (const step of changeTool(9999, [0, 0], [0, 0], 1)) {
      if (step.echo) read(step.echo)
      step.output(machine).forEach(read)
    }
    read("done atc")
    machine.mpos = [Number(x), Number(y), -3]
    for (const step of originRoutine(code, machine.mpos, 1, stock)) {
      if (step.echo) read(step.echo)
      step.output(machine).forEach(read)
    }
    read("done atc")
  }
  return parser.list
}
