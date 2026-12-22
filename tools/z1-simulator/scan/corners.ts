import { MakeraMeasurements } from "../../../src/machine/firmware/makera/measurements.ts"
import type { Telemetry } from "../../../src/machine/contract/index.ts"
import { changeTool, originRoutine } from "../automation.ts"
import { MotionQueue } from "../motion-queue.ts"
import type { Xyz } from "../motion-queue.ts"
import { Z1_DEFAULT_LIMITS } from "../../../src/domain/fixtures/makera-z1/motion.ts"
import type { AutomationMachine, Step } from "../automation.ts"

/** Offline replay of the four compiled starts and native scripts. No transport.
 * Model operator confirmation of each manual change and the tool number report. */
export function simulateCorners(
  program: string,
  stock: { min: [number, number]; max: [number, number] },
  surface: number,
  observe?: (point: Xyz) => void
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
  const queue = new MotionQueue(Z1_DEFAULT_LIMITS, () => 1)
  // Run each script movement to rest before releasing its simulated reports.
  function travel(from: Xyz, to: Xyz, code: string) {
    const touches = code.startsWith("G38")
    const rate = Number(/F([0-9.]+)/.exec(code)?.[1] ?? Z1_DEFAULT_LIMITS.seek)
    queue.push(
      { from, to: [...to], rate, touches, line: 0, arc: null, g123: false },
      at
    )
    queue.flush(at)
    const limit = at + 120000
    while (!queue.idle(at)) {
      if (at >= limit) throw Error("Motion did not settle")
      const point = queue.position(at)
      if (point) observe?.(point)
      at += 10
    }
    observe?.([...to])
  }
  function script(steps: Step[]) {
    if (!steps.length) throw Error("Unreachable corner")
    for (const step of steps) {
      if (step.echo) read(step.echo)
      const before: Xyz = [...machine.mpos]
      const replies = step.output(machine)
      travel(before, machine.mpos, step.runs ?? step.echo ?? "")
      replies.forEach(read)
    }
    read("done atc")
  }
  let phase = "select",
    count = 0
  for (const raw of program.split("\n")) {
    const code = raw.split(";")[0].trim()
    if (!code) continue
    const lift = /^G53 G0 Z([-0-9.]+)$/.exec(code)
    const xy = /^G53 G0 X([-0-9.]+) Y([-0-9.]+)$/.exec(code)
    if (code === "M6 T9999") {
      if (phase !== "select") throw Error("Unexpected tool change")
      script(
        changeTool(9999, [0, 0], [0, 0], 1, [machine.mpos[0], machine.mpos[1]])
      )
      phase = "lift"
    } else if (lift) {
      if ((phase !== "lift" && phase !== "select") || Number(lift[1]) !== -3)
        throw Error("Invalid lift")
      const [x, y] = machine.mpos
      travel([...machine.mpos], [x, y, -3], code)
      machine.mpos[2] = -3
      if (phase === "lift") phase = "approach"
    } else if (xy) {
      if (phase !== "approach" || machine.mpos[2] !== -3)
        throw Error("Missing clearance")
      const target: Xyz = [Number(xy[1]), Number(xy[2]), machine.mpos[2]]
      if (!target.every(Number.isFinite)) throw Error("Invalid approach")
      travel([...machine.mpos], target, code)
      machine.mpos = target
      phase = "wait"
    } else if (code === "M400" && phase === "wait") phase = "cycle"
    else if (code.startsWith("M480.")) {
      if (
        phase !== "cycle" ||
        !code.startsWith("M480." + [4, 3, 2, 1][count] + " ")
      )
        throw Error("Unexpected cycle")
      script(originRoutine(code, [...machine.mpos], 1, stock))
      count++
      phase = "select"
    } else if (phase !== "select" || /^G(?:53\s+)?G?0*[01]\s+[XYZ]/.test(code))
      throw Error("Unexpected travel")
  }
  if (count !== 4 || phase !== "select")
    throw Error("Expected four compiled corners")
  return parser.list
}
