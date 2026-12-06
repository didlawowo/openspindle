import { render } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { toast } from "sonner"
import { Providers, testStores } from "@/test/harness"
import { WorkspaceStore } from "@/app/workspace/store"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import type { Stock } from "@/domain/stock/stock"
import type * as ProbedStock from "./probed-stock"
import type { ProbedCorner } from "./probed-stock"
import { ProbedStockPlacer } from "./use-probed-stock"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("./use-job-view", () => ({ useJobView: () => ({ kind: "idle" }) }))
const pending = vi.hoisted(() => ({ corners: [] as ProbedCorner[] }))
vi.mock("./probed-stock", async (actual) => ({
  ...(await actual<typeof ProbedStock>()),
  pendingProbedCorners: (_view: unknown, placed: ReadonlySet<string>) =>
    pending.corners.filter(({ key }) => !placed.has(key)),
}))

const stock: Stock = {
  id: "stock-1",
  name: "Aluminium",
  material: "aluminium",
  width: 150,
  depth: 100,
  height: 4,
  color: "#888888",
}

function mount(height: number | null, key: string, plateId?: string) {
  const plate = createPlate(
    createPlateSetup({ stock, stockSource: "assigned" })
  )
  const stores = testStores()
  const workspace = new WorkspaceStore({
    ...stores.workspace.state,
    plates: [plate],
    selectedPlateId: plate.id,
  })
  pending.corners = [
    {
      key,
      plateId: plateId ?? plate.id,
      deviceId: null,
      corner: "back-left",
      found: [-189.611, -97.772],
      height,
    },
  ]
  const placer = () => (
    <Providers stores={{ ...stores, workspace }}>
      <ProbedStockPlacer />
    </Providers>
  )
  const { rerender } = render(placer())
  return {
    before: plate,
    after: workspace.state.plates[0],
    rerender: () => rerender(placer()),
  }
}

describe("ProbedStockPlacer", () => {
  beforeEach(() => vi.clearAllMocks())

  test("a probed corner sets its plate's stock and says the thickness measured", () => {
    const { before, after } = mount(5.0891, "job:measured")
    expect(after.setup.stockAnchor).not.toEqual(before.setup.stockAnchor)
    expect(after.setup.stock?.height).toBe(5.089)
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "The plate's stock is set on the probed corner, 5.089 mm thick as measured.",
      { description: undefined }
    )
  })

  test("without a thickness measured, the toast says the stock kept its own", () => {
    mount(null, "job:unmeasured")
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "The plate's stock is set on the probed corner. Its thickness was not measured: it keeps the one it had.",
      { description: undefined }
    )
  })

  test("a corner whose plate is gone shows nothing", () => {
    const { before, after } = mount(5, "job:gone", "gone")
    expect(after).toBe(before)
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  test("a corner done after the placer mounted is set when it shows", () => {
    const { rerender } = mount(5, "job:later")
    vi.clearAllMocks()
    pending.corners = [{ ...pending.corners[0], key: "job:later-2" }]
    rerender()
    expect(toast.success).toHaveBeenCalledOnce()
  })
})
