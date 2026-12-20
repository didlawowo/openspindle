import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { disconnectedSnapshot } from "@/machine/contract"
import type { MachineSnapshot, Telemetry } from "@/machine/contract"
import { DeviceJogCard } from "./device-jog-card"
import { DeviceToolCard } from "./device-tool-card"
import { DevicePanel } from "./device-panel"

// Keep the panel's real buttons and dialog. The cards just receive its command handlers.
vi.mock("./device-jog-card", () => ({ DeviceJogCard: vi.fn(() => null) }))
vi.mock("./device-tool-card", () => ({ DeviceToolCard: vi.fn(() => null) }))
vi.mock("./device-accessories-card", () => ({
  DeviceAccessoriesCard: () => null,
}))
vi.mock("./device-coordinates-card", () => ({
  DeviceCoordinatesCard: () => null,
}))
vi.mock("./device-overrides-card", () => ({ DeviceOverridesCard: () => null }))
vi.mock("./device-simulator-card", () => ({ DeviceSimulatorCard: () => null }))
vi.mock("./device-spindle-card", () => ({ DeviceSpindleCard: () => null }))
vi.mock("./device-status-card", () => ({ DeviceStatusCard: () => null }))
vi.mock("./machine-diagnosis", () => ({ MachineDiagnosis: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }))

const mutation = () => ({
  mutate: vi.fn(),
  mutateAsync: vi.fn(),
  reset: vi.fn(),
  isPending: false,
  error: null as Error | null,
})
const command = mutation()
const stop = mutation()
const reset = mutation()
let snapshot: MachineSnapshot
vi.mock("@/platform/machine", () => ({
  useMachineSnapshot: () => snapshot,
  useMachineCommand: () => command,
  useStopMachine: () => stop,
  useResetMachine: () => reset,
}))

const device = { name: "Z1", host: "127.0.0.1", port: 2222, model: "Z1" }
const ready = { allowed: true, reason: null, deferred: false }
const openPicker = vi.fn()
const panel = () => <DevicePanel openPicker={openPicker} />
const button = (name: string) => screen.getByRole("button", { name })
const jogCard = () => vi.mocked(DeviceJogCard).mock.lastCall![0]
const toolCard = () => vi.mocked(DeviceToolCard).mock.lastCall![0]

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [command, stop, reset]) {
    action.isPending = false
    action.error = null
  }
  const offline = disconnectedSnapshot()
  snapshot = {
    ...offline,
    connection: { ...offline.connection, status: "connected", device },
    availability: {
      ...offline.availability,
      unlock: ready,
      stop: ready,
      reset: ready,
      home: ready,
      changeTool: ready,
    },
  }
})
afterEach(() => {
  vi.useRealTimers()
})

test("explains disabled controls and shows both restart notices when disconnected", () => {
  snapshot = disconnectedSnapshot()
  snapshot.connection.restartNeeded = true
  snapshot.connection.restarting = true
  render(panel())
  expect(screen.getByText("Restarting")).toBeInTheDocument()
  expect(
    screen.getByText("Saved settings take effect once the machine restarts.")
  ).toBeInTheDocument()
  expect(screen.getByText(/^The machine is restarting\./)).toBeInTheDocument()
  fireEvent.click(button("Connect device"))
  expect(openPicker).toHaveBeenCalledOnce()
  for (const name of ["Unlock", "Reset", "Reset now", "Stop"]) {
    expect(
      screen.getByRole("group", { name: name + " unavailable" })
    ).toContainElement(button(name))
    expect(button(name)).toBeDisabled()
  }
  jogCard().execute({ type: "home" })
  toolCard().change(2)
  expect(command.mutate).not.toHaveBeenCalled()
  expect(command.mutateAsync).not.toHaveBeenCalled()
})

test("shows the connected host, unlocks explicitly, and keeps Stop available during commands", () => {
  const { rerender } = render(panel())
  expect(screen.getByText(device.host)).toBeInTheDocument()
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  expect(
    screen.queryByText(/^The machine is restarting\./)
  ).not.toBeInTheDocument()
  expect(screen.queryByText("Reset now")).not.toBeInTheDocument()
  expect(button("Connection")).toBeEnabled()
  fireEvent.click(button("Unlock"))
  expect(command.mutate).toHaveBeenCalledWith(
    { type: "unlock" },
    expect.any(Object)
  )
  command.mutate.mock.calls[0][1].onSuccess()
  expect(toast.success).toHaveBeenCalledWith("Unlocked", {
    description:
      "Home the machine before running a program: its position may have changed.",
  })
  for (const action of [command, stop, reset]) {
    action.isPending = true
    rerender(panel())
    expect(button("Reset")).toBeDisabled()
    expect(button("Unlock")).toBeDisabled()
    expect(button("Stop")).toBeEnabled()
    action.isPending = false
  }
  fireEvent.click(button("Stop"))
  expect(stop.mutate).toHaveBeenCalledOnce()
  snapshot.activity = { kind: "command", label: "Homing", startedAt: 1 }
  rerender(panel())
  expect(button("Connection")).toBeDisabled()
  expect(screen.getByRole("status")).toHaveTextContent("Homing…")
})

test.each(["Reset", "Reset now"])(
  "%s waits for the confirmation dialog",
  async (name) => {
    snapshot.connection.restartNeeded = name === "Reset now"
    render(panel())
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    fireEvent.click(button(name))
    const dialog = await screen.findByRole("alertdialog")
    expect(reset.mutate).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset" }))
    expect(reset.mutate).toHaveBeenCalledOnce()
  }
)

test("a command failure takes precedence over a connection error until dismissed", () => {
  snapshot.connection.error = "Link down"
  const { rerender } = render(panel())
  expect(screen.getByRole("alert")).toHaveTextContent("Link down")
  for (const [action, message] of [
    [command, "Command failed"],
    [reset, "Reset failed"],
    [stop, "Stop failed"],
  ] as const) {
    action.error = new Error(message)
    rerender(panel())
    expect(screen.getByRole("alert")).toHaveTextContent(message)
    expect(screen.queryByText("Link down")).not.toBeInTheDocument()
  }
  fireEvent.click(button("Dismiss command error"))
  for (const action of [command, reset, stop])
    expect(action.reset).toHaveBeenCalledOnce()
})

test("confirmation expires after 2.5 seconds and is cleared on device changes", () => {
  vi.useFakeTimers()
  const { rerender } = render(panel())
  const status = screen.getByRole("status")
  expect(status).toBeEmptyDOMElement()
  expect(vi.getTimerCount()).toBe(0)
  const home = () => {
    act(() => jogCard().execute({ type: "home" }))
    expect(command.mutate).toHaveBeenLastCalledWith(
      { type: "home" },
      expect.any(Object)
    )
    expect(status).toBeEmptyDOMElement()
    act(() => {
      command.mutate.mock.lastCall![1].onSuccess()
    })
    expect(status).toHaveTextContent("Command confirmed")
  }
  home()
  act(() => {
    vi.advanceTimersByTime(2499)
  })
  expect(status).toHaveTextContent("Command confirmed")
  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(status).toBeEmptyDOMElement()
  home()
  snapshot.connection.device = { ...device, port: 2223 }
  rerender(panel())
  expect(status).toBeEmptyDOMElement()
  expect(vi.getTimerCount()).toBe(0)
})

test("remeasures the held tool by clearing it first, and sends a direct change without telemetry", async () => {
  snapshot.telemetry = {
    receivedAt: Date.now(),
    state: "Idle",
    tool: 3,
  } as Telemetry
  const { rerender } = render(panel())
  await act(async () => toolCard().change(3))
  expect(command.mutateAsync.mock.calls).toEqual([
    [{ type: "setTool", tool: -1 }],
    [{ type: "changeTool", tool: 3 }],
  ])
  expect(screen.getByRole("status")).toHaveTextContent("Command confirmed")
  snapshot.telemetry = null
  rerender(panel())
  command.mutateAsync.mockRejectedValueOnce(new Error("Tool change failed"))
  await act(async () => toolCard().change(2))
  expect(command.mutateAsync).toHaveBeenCalledTimes(3)
  expect(command.mutateAsync).toHaveBeenLastCalledWith({
    type: "changeTool",
    tool: 2,
  })
  expect(screen.getByRole("status")).toBeEmptyDOMElement()
})
