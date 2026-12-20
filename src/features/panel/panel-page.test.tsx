import { QueryClient } from "@tanstack/react-query"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { toast } from "sonner"
import { beforeEach, expect, test, vi } from "vitest"
import { DeviceJogCard } from "@/features/device/device-jog-card"
import type { JobEta } from "@/features/job/use-job-timeline"
import { disconnectedSnapshot } from "@/machine/contract"
import type { JobState, MachineSnapshot, Telemetry } from "@/machine/contract"
import { machineKeys } from "@/platform/machine"
import { renderWithProviders } from "@/test/harness"
import { PanelPage } from "./panel-page"

let eta: JobEta | null
vi.mock("@/features/job/use-job-timeline", () => ({
  useJobTimeline: () => ({ eta }),
}))
vi.mock("@/features/device/device-jog-card", { spy: true })
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

beforeEach(() => {
  vi.clearAllMocks()
  eta = null
})

const ready = { allowed: true, reason: null, deferred: false }
const offline = disconnectedSnapshot()
const connected: MachineSnapshot = {
  ...offline,
  connection: {
    ...offline.connection,
    status: "connected",
    id: "sim",
    device: { name: "Simulator", host: "127.0.0.1", port: 2222, model: "Z1" },
  },
  availability: {
    ...offline.availability,
    reset: ready,
    jog: ready,
    stop: ready,
    pause: ready,
    resume: ready,
  },
}
const job: JobState = {
  id: "1",
  name: "Plate.nc",
  phase: "running",
  progress: { line: 5, percent: 25, elapsedSeconds: 65 },
  path: "/Plate.nc",
  program: {
    parts: [],
    lineCount: 20,
    bytes: 120,
    pauseLines: [],
    changes: [],
    changeCount: 0,
  },
  part: 0,
  transfer: { uploadedBytes: 120, verifiedBytes: 120, totalBytes: 120 },
  resumedLine: null,
  wait: null,
  faults: [],
  measurements: [],
  overdue: false,
  bedClean: null,
  error: null,
  startedAt: 0,
  endedAt: null,
}

function renderPanel(snapshot: MachineSnapshot) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(machineKeys.snapshot, snapshot)
  const { host } = renderWithProviders(<PanelPage />, { queryClient })
  return host.machine.current()
}

const button = (name: string) => screen.getByRole("button", { name })

test("starts on Follow without a device, with Reset unavailable and no job controls", () => {
  renderPanel(offline)
  const panel = screen.getByRole("region", { name: "Machine panel, 480 × 320" })
  expect(screen.getByRole("tab", { name: "Follow" })).toHaveAttribute(
    "aria-selected",
    "true"
  )
  expect(panel).toHaveTextContent("No device connected")
  expect(panel).toHaveTextContent("Disconnected")
  expect(
    screen.getByText("—", { selector: "p span" }).parentElement
  ).toHaveTextContent(/^Tool —$/)
  expect(
    screen.getByRole("group", { name: "Reset unavailable" })
  ).toContainElement(button("Reset"))
  expect(button("Reset")).toBeDisabled()
  expect(
    screen.queryByRole("button", { name: /Stop|Pause|Resume|Run/ })
  ).not.toBeInTheDocument()
})

test("shows position, tools, live job progress and the timeline's remaining time", async () => {
  const telemetry = {
    receivedAt: Date.now(),
    state: "Run",
    tool: 3,
    requestedTool: 0,
    work: { x: 1.5, y: -2, z: 3, a: 0, b: null },
  } as Telemetry
  eta = { remaining: true, seconds: 90, toolChanges: 0 }
  const machine = renderPanel({ ...connected, telemetry, job })
  expect(screen.getByText("Simulator")).toBeInTheDocument()
  expect(screen.getAllByRole("term").map((axis) => axis.textContent)).toEqual([
    "X",
    "Y",
    "Z",
    "A",
  ])
  expect(
    screen.getAllByRole("definition").map((value) => value.textContent)
  ).toEqual(["1.50", "-2.00", "3.00", "0.00"])
  expect(screen.getByText("T3").parentElement).toHaveTextContent(
    /^Tool T3 · requested T0$/
  )
  for (const text of [
    "Plate.nc",
    "Running · 25%",
    "Line 5 of 20",
    "1 min 5 s",
    "1:30 left",
  ])
    expect(screen.getByText(text)).toBeInTheDocument()
  expect(
    screen.queryByRole("button", { name: /Resume|Run/ })
  ).not.toBeInTheDocument()
  expect(button("Stop")).toBeEnabled()
  await userEvent.click(button("Pause"))
  await waitFor(() =>
    expect(machine.execute).toHaveBeenCalledWith({ type: "pause" })
  )
})

test("offers Resume for a held job without displaying the plan duration", async () => {
  eta = { remaining: false, seconds: 90, toolChanges: 0 }
  const machine = renderPanel({
    ...connected,
    job: { ...job, phase: "paused" },
  })
  expect(screen.queryByText(/1:30/)).not.toBeInTheDocument()
  expect(
    screen.queryByRole("button", { name: "Pause" })
  ).not.toBeInTheDocument()
  await userEvent.click(button("Resume"))
  await waitFor(() =>
    expect(machine.execute).toHaveBeenCalledWith({ type: "resume" })
  )
})

test("keeps Stop on both tabs even without a job, and sends only valid jogs", async () => {
  const user = userEvent.setup()
  const machine = renderPanel(connected)
  vi.mocked(machine.execute).mockRejectedValue(new Error("Jog refused"))
  expect(button("Stop")).toBeEnabled()
  await user.click(screen.getByRole("tab", { name: "Controls" }))
  expect(screen.getByText("0.100")).toBeInTheDocument()
  expect(screen.getByText("1.000")).toBeInTheDocument()
  expect(screen.getByText("10.000")).toBeInTheDocument()
  expect(screen.queryByText(/^(0\.010|5\.000)$/)).not.toBeInTheDocument()
  // Even a direct call from the jog card must not dispatch an unavailable command.
  const [card] = vi.mocked(DeviceJogCard).mock.lastCall!
  card.execute({ type: "home" })
  await user.click(screen.getByText("0.100"))
  await user.click(button("Jog X positive"))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Jog refused"))
  expect(machine.execute).toHaveBeenCalledExactlyOnceWith({
    type: "jog",
    axis: "X",
    distance: 0.1,
    speedScale: 0.1,
  })
  await user.click(button("Stop"))
  await waitFor(() => expect(machine.stop).toHaveBeenCalledOnce())
  expect(machine.run).not.toHaveBeenCalled()
})

test("only resets after confirmation and reports the failure once", async () => {
  const user = userEvent.setup()
  const machine = renderPanel(connected)
  vi.mocked(machine.reset).mockRejectedValue(new Error("Reset failed"))
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  await user.click(button("Reset"))
  const dialog = await screen.findByRole("alertdialog", {
    name: "Reset the machine?",
  })
  expect(machine.reset).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole("button", { name: "Reset" }))
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Reset failed")
  )
  expect(machine.reset).toHaveBeenCalledOnce()
})
