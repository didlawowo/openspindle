import { act, renderHook } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { Providers, testStores } from "@/test/harness"
import { WorkspaceStore } from "@/app/workspace/store"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { createTool } from "@/domain/tools/tool"
import { plateReach } from "@/domain/probing/tasks/origin/reach"
import { useProbeReach } from "./use-probe-reach"

vi.mock("@/domain/probing/tasks/origin/reach", () => ({
  plateReach: vi.fn(
    (plate: Plate, plates: readonly Plate[], tools: readonly unknown[]) => [
      { operationId: plate.id, piece: String(plates.length), hazards: tools },
    ]
  ),
}))

const plate = createPlate(
  createPlateSetup({ stock: null, stockSource: "unspecified" })
)

function renderReach(subject: Plate | null) {
  const stores = testStores()
  const workspace = new WorkspaceStore({
    ...stores.workspace.state,
    plates: [plate],
    selectedPlateId: plate.id,
  })
  const hook = renderHook(() => useProbeReach(subject), {
    wrapper: ({ children }) => (
      <Providers stores={{ ...stores, workspace }}>{children}</Providers>
    ),
  })
  return { ...hook, workspace }
}

describe("useProbeReach", () => {
  test("follows the plate among the bed's plates, with the library's tools", () => {
    const { result } = renderReach(plate)
    expect(plateReach).toHaveBeenLastCalledWith(plate, [plate], [])
    expect(result.current).toEqual([
      { operationId: plate.id, piece: "1", hazards: [] },
    ])
  })

  test("without a plate there is nothing to check", () => {
    expect(renderReach(null).result.current).toEqual([])
  })

  test("a tool added to the library is checked again", () => {
    const { result, workspace } = renderReach(plate)
    const probe = { ...createTool(), id: "probe" }
    act(() => {
      workspace.store.setState((state) => ({ ...state, tools: [probe] }))
    })
    expect(result.current[0].hazards).toEqual([probe])
  })
})
