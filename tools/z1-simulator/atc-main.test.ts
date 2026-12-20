import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  simulatorClose: vi.fn(),
  actuatorClose: vi.fn(),
  cameraClose: vi.fn(),
  serveSimulator: vi.fn(),
  serveAtc: vi.fn(),
  startCamera: vi.fn(),
}))

vi.mock("./server.ts", () => ({
  DEFAULT_SIMULATOR_OPTIONS: {},
  serveSimulator: mocks.serveSimulator,
}))
vi.mock("./atc-server.ts", () => ({ serveAtc: mocks.serveAtc }))
vi.mock("./camera.ts", () => ({ startCamera: mocks.startCamera }))

const originalArgs = process.argv
const exited = new Error("process.exit")
const signalHandlers = new Map<string, () => void>()

async function main(...args: string[]) {
  process.argv = [originalArgs[0], "main.ts", ...args]
  await import("./main.ts")
}

describe("external ATC simulator command line", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    signalHandlers.clear()
    mocks.serveSimulator.mockResolvedValue({
      device: {},
      close: mocks.simulatorClose,
    })
    mocks.serveAtc.mockResolvedValue({ port: 2230, close: mocks.actuatorClose })
    mocks.startCamera.mockReturnValue({ close: mocks.cameraClose })
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw exited
    })
    const on = process.on.bind(process)
    vi.spyOn(process, "on").mockImplementation((event, listener) => {
      if (event === "SIGINT" || event === "SIGTERM") {
        signalHandlers.set(event, listener as () => void)
        return process
      }
      return on(event, listener)
    })
  })

  afterEach(() => {
    process.argv = originalArgs
    vi.restoreAllMocks()
  })

  it("keeps the existing ATC and external actuator independently opt-in", async () => {
    await main("--atc")
    expect(mocks.serveSimulator).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ atc: true }),
      })
    )
    expect(mocks.serveAtc).not.toHaveBeenCalled()
    expect(signalHandlers.get("SIGTERM")).toBeTypeOf("function")
    expect(() => signalHandlers.get("SIGTERM")?.()).toThrow(exited)
    expect(mocks.simulatorClose).toHaveBeenCalledOnce()
    expect(mocks.cameraClose).toHaveBeenCalledOnce()
    expect(mocks.actuatorClose).not.toHaveBeenCalled()
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it("starts on the default port without a fault and stops on SIGINT", async () => {
    await main("--atc-actuator")
    expect(mocks.serveAtc).toHaveBeenCalledExactlyOnceWith(2230, "none")
    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(/ {2}ATC actuator simulator on 127\.0\.0\.1:2230$/)
    )
    expect(() => signalHandlers.get("SIGINT")?.()).toThrow(exited)
    expect(mocks.actuatorClose).toHaveBeenCalledOnce()
    expect(mocks.simulatorClose).toHaveBeenCalledOnce()
    expect(mocks.cameraClose).toHaveBeenCalledOnce()
    expect(process.exit).toHaveBeenCalledWith(0)
  })

  it.each([1, 65535])(
    "accepts ATC port %s with fault injection",
    async (port) => {
      await main(
        "--atc-actuator",
        "--atc-port",
        String(port),
        "--atc-fault",
        "lost-steps"
      )
      expect(mocks.serveAtc).toHaveBeenCalledExactlyOnceWith(port, "lost-steps")
    }
  )

  it.each(["0", "65536", "1.5", "invalid"])(
    "rejects ATC port %s",
    async (port) => {
      await expect(main("--atc-actuator", "--atc-port", port)).rejects.toBe(
        exited
      )
      expect(console.error).toHaveBeenCalledWith(
        "--atc-port must be an integer from 1 to 65535"
      )
      expect(process.exit).toHaveBeenCalledWith(1)
      expect(mocks.serveSimulator).not.toHaveBeenCalled()
    }
  )

  it("documents the actuator switches without starting either simulator", async () => {
    await expect(main("--help")).rejects.toBe(exited)
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining(
        "--atc-actuator           serve a fake external ATC actuator on loopback TCP"
      )
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining(
        "--atc-port <n>           actuator TCP port (default 2230)"
      )
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining("--atc-fault <name>")
    )
    expect(process.exit).toHaveBeenCalledWith(0)
    expect(mocks.serveSimulator).not.toHaveBeenCalled()
  })

  it("rejects an unknown fault before opening any simulated endpoint", async () => {
    await expect(main("--atc-fault", "bad")).rejects.toBe(exited)
    expect(console.error).toHaveBeenCalledWith(
      "Unknown --atc-fault; see --help"
    )
    expect(process.exit).toHaveBeenCalledWith(1)
    expect(mocks.serveSimulator).not.toHaveBeenCalled()
  })

  it("closes the Z1 listener if starting the actuator fails", async () => {
    mocks.serveAtc.mockRejectedValueOnce(new Error("EADDRINUSE"))
    await expect(main("--atc-actuator", "--atc-port", "4567")).rejects.toBe(
      exited
    )
    expect(mocks.simulatorClose).toHaveBeenCalledOnce()
    expect(mocks.startCamera).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(
      "The ATC simulator could not listen on 127.0.0.1:4567: Error: EADDRINUSE"
    )
    expect(process.exit).toHaveBeenCalledWith(1)
  })
})
