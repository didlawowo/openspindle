import { QueryClient } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { toast } from "sonner"
import { firmwareSetup } from "@/app/workspace/firmware-setup"
import { WorkspaceStore } from "@/app/workspace/store"
import { MakeraZ1 } from "@/domain/fixtures/makera-z1/makera-z1"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import { disconnectedSnapshot, machineId } from "@/machine/contract"
import type { MachineSnapshot, Telemetry } from "@/machine/contract"
import { machineKeys } from "@/platform/machine"
import { fakeHost, Providers, testStores } from "@/test/harness"
import { useBedPicture } from "./bed-picture"
import { usePhotographBed } from "./use-photograph-bed"
import { usePlaceStock } from "./use-place-stock"

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))

const kit = new MakeraZ1()
const stock = {
  id: "stock",
  name: "Stock",
  material: "Metal",
  width: 60,
  depth: 40,
  height: 10,
  color: "#888888",
}
const allowed = { allowed: true, deferred: false, reason: null }

function renderPhoto(hostname: string, port = 2223) {
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
  const device = { host: hostname, name: "Z1", port, model: "Z1" }
  const plate = createPlate({
    ...createPlateSetup({
      deviceId: machineId(device),
      stock,
      stockSource: "assigned",
      fixtures: [],
    }),
    stockAnchor: [20, 60, 0],
  })
  const stores = testStores()
  const workspace = new WorkspaceStore({
    ...stores.workspace.state,
    plates: [plate],
    selectedPlateId: plate.id,
  })
  const host = fakeHost()
  const machine = host.machine.current()
  const setup = firmwareSetup(plate, kit)
  let y = 180
  let revision = 1
  const snapshot = (): MachineSnapshot => {
    const [x, my, z] = kit.firmware.machinePosition(setup, [180, y, 80])
    return {
      ...disconnectedSnapshot(revision),
      connection: {
        ...disconnectedSnapshot().connection,
        id: "connected",
        status: "connected",
        device,
      },
      features: {
        atc: false,
        camera: true,
        bedClean: false,
        anchors: true,
        configuration: true,
      },
      availability: {
        ...disconnectedSnapshot().availability,
        goTo: allowed,
        jog: allowed,
      },
      limits: {
        jogMinDistance: 0.01,
        jogMaxDistance: 60,
        jogMinSpeedScale: 0.01,
        jogMaxSpeedScale: 0.25,
        spindleRpmMin: 1000,
        spindleRpmMax: 10000,
        overrideMin: 50,
        overrideMax: 150,
      },
      telemetry: { machine: { x, y: my, z, a: null, b: null } } as Telemetry,
    }
  }
  machine.snapshot = vi.fn(async () => snapshot())
  machine.execute = vi.fn(async (command) => {
    if (command.type === "goTo") y = 180
    if (command.type === "jog") y += command.distance
    revision += 1
    return snapshot()
  })
  const stop = vi.fn()
  machine.watchCamera = vi.fn((listener) => {
    listener({ kind: "status", status: "error" })
    return stop
  })
  const queryClient = new QueryClient()
  queryClient.setQueryData(machineKeys.snapshot, snapshot())
  const hook = renderHook(
    () => ({
      photograph: usePhotographBed(),
      place: usePlaceStock(),
      picture: useBedPicture(),
    }),
    {
      wrapper: ({ children }) => (
        <Providers
          host={host}
          queryClient={queryClient}
          stores={{ ...stores, workspace }}
        >
          {children}
        </Providers>
      ),
    }
  )
  return { ...hook, workspace, plate, machine, stop }
}

describe("photographing the simulator's bed", () => {
  test.each([2223, 2222])(
    "photographs the stock, then places it back from the saved picture (%s)",
    async (port) => {
      const { result, machine, workspace, plate } = renderPhoto(
        "127.0.0.1",
        port
      )
      expect(result.current.photograph.reason).toBeNull()
      act(() => result.current.photograph.run())
      // Finish the wait as soon as the operation reports either outcome: a
      // broken capture should fail its assertions, not waste the mutation budget.
      await waitFor(
        () => {
          expect(
            vi.mocked(toast.success).mock.calls.length +
              vi.mocked(toast.error).mock.calls.length
          ).toBeGreaterThan(0)
        },
        { timeout: 10000 }
      )
      expect(toast.error).not.toHaveBeenCalled()
      expect(toast.success).toHaveBeenCalledTimes(1)
      expect(machine.watchCamera).not.toHaveBeenCalled()
      expect(result.current.photograph.shooting).toBe(false)
      expect(result.current.picture.picture?.pixels.length).toBeGreaterThan(0)
      const found = result.current.picture.found!
      expect(found.camera.shade?.shading).toEqual([0, 0, 0, 0, 0])
      expect(found.photos.map((photo) => photo.spindleY)).toEqual([
        163, 103, 43,
      ])
      expect(found.objects.some((object) => object.kind === "stock")).toBe(true)
      expect(machine.execute).toHaveBeenNthCalledWith(1, {
        type: "goTo",
        target: "clearance",
      })
      expect(machine.execute).toHaveBeenLastCalledWith({
        type: "goTo",
        target: "clearance",
      })
      act(() => {
        expect(
          workspace.dispatch({
            type: "plate.moveItem",
            plateId: plate.id,
            item: { kind: "stock" },
            delta: [35, 20, 0],
          }).ok
        ).toBe(true)
      })
      expect(workspace.state.plates[0].setup.stockAnchor).toEqual([55, 80, 0])
      act(() => result.current.place.run())
      const anchor = workspace.state.plates[0].setup.stockAnchor
      expect(Math.abs(anchor[0] - 20)).toBeLessThan(3)
      expect(Math.abs(anchor[1] - 60)).toBeLessThan(3)
      expect(anchor[2]).toBe(0)
      expect(toast.error).not.toHaveBeenCalled()
    },
    20000
  )

  test("a real machine with no images still fails before any motion", async () => {
    const { result, machine, stop } = renderPhoto("192.168.1.42")
    act(() => result.current.photograph.run())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(machine.watchCamera).toHaveBeenCalledTimes(1)
    expect(machine.execute).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(result.current.photograph.shooting).toBe(false)
  })
})
