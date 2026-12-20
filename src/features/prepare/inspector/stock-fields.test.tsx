import { fireEvent, screen, waitFor } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { createPlateSetup } from "@/domain/plate/plate"
import { renderWithProviders } from "@/test/harness"
import { StockFields } from "./stock-fields"

test("the inspector assigns the edited shape to the plate", async () => {
  const stock = {
    id: "piece",
    name: "Aluminium",
    material: "Metal",
    color: "#888888",
    width: 80,
    depth: 50,
    height: 5,
  }
  const setup = createPlateSetup({ stock, stockSource: "assigned" })
  const change = vi.fn()
  renderWithProviders(
    <StockFields plateId="plate" setup={setup} onChange={change} />
  )
  fireEvent.click(screen.getByText("Add cut-out"))
  fireEvent.click(screen.getByText("Add cut-out"))
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith({
      stock: { ...stock, cutouts: [{ x: 0, y: 0, width: 40, depth: 25 }] },
      stockSource: "assigned",
    })
  )
})
