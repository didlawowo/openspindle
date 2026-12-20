import { fireEvent, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { expect, test, vi } from "vitest"
import { WorkspaceStore } from "@/app/workspace/store"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import { fail } from "@/domain/primitives"
import type { Stock } from "@/domain/stock/stock"
import { renderWithProviders, testStores } from "@/test/harness"
import { StockDialog } from "./stock-dialog"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

const cut = { x: 10, y: 5, width: 30, depth: 20 }
const piece = {
  id: "sheet",
  name: "Sheet",
  material: "Metal",
  color: "#888888",
  width: 80,
  depth: 50,
  height: 5,
}
const other = { ...piece, id: "wood", name: "Walnut", cutouts: [cut] }

function openStock(stock: Stock | null) {
  vi.mocked(toast.error).mockClear()
  const stores = testStores()
  const plate = createPlate(
    createPlateSetup({ stock, stockSource: stock ? "assigned" : "unspecified" })
  )
  const workspace = new WorkspaceStore({
    ...stores.workspace.state,
    plates: [plate],
    selectedPlateId: plate.id,
    stocks: [piece, other],
  })
  renderWithProviders(<StockDialog plateId={plate.id} onClose={vi.fn()} />, {
    stores: { ...stores, workspace },
  })
  return workspace
}

test("a plate's resized copy keeps its own dimensions and cut-outs", async () => {
  const current = { ...piece, width: 60, cutouts: [cut] }
  const workspace = openStock(current)
  const dispatch = vi.spyOn(workspace, "dispatch")
  fireEvent.click(screen.getByText("Remove cut-out"))
  const updated = { ...current, cutouts: undefined }
  expect(dispatch).toHaveBeenCalledWith({
    type: "plate.setup",
    plateId: workspace.state.selectedPlateId,
    patch: { stock: updated, stockSource: "assigned" },
  })
  await waitFor(() =>
    expect(workspace.state.plates[0].setup.stock).toEqual(updated)
  )
  expect(workspace.state.stocks).toEqual([piece, other])
  expect(toast.error).not.toHaveBeenCalled()
})

test("choosing another stock edits only that library entry", () => {
  const workspace = openStock(piece)
  fireEvent.click(screen.getByText("Walnut"))
  fireEvent.click(screen.getByText("Remove cut-out"))
  expect(workspace.state.stocks).toEqual([
    piece,
    { ...other, cutouts: undefined },
  ])
  expect(workspace.state.plates[0].setup.stock).toEqual(piece)
  expect(toast.error).not.toHaveBeenCalled()
})

test("a plate without stock edits the selection and reports a refusal", () => {
  const workspace = openStock(null)
  expect(screen.queryByText("Through-cutouts")).toBeNull()
  fireEvent.click(screen.getByText("Walnut"))
  vi.spyOn(workspace, "dispatch").mockReturnValueOnce(fail("Library locked"))
  fireEvent.click(screen.getByText("Remove cut-out"))
  expect(toast.error).toHaveBeenCalledWith("Library locked")
  expect(workspace.state.stocks).toEqual([piece, other])
})

test("a plate whose stock is absent from the library still offers its cuts", () => {
  openStock({ ...piece, id: "private", cutouts: [cut] })
  expect(screen.getByText("Remove cut-out")).toBeVisible()
})
