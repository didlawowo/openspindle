import { useState } from "react"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import type { Stock } from "@/domain/stock/stock"
import { renderWithProviders } from "@/test/harness"
import { CutoutFields } from "./cutout-fields"

const original: Stock = {
  id: "aluminium",
  name: "Aluminium",
  material: "Metal",
  width: 150,
  depth: 100,
  height: 5,
  color: "#888888",
}

test("adds, edits and removes a cut; an invalid draft is not committed", async () => {
  const changed = vi.fn<(stock: Stock) => void>()
  function Editor() {
    const [stock, setStock] = useState(original)
    return (
      <CutoutFields
        stock={stock}
        onChange={(next) => {
          changed(next)
          setStock(next)
        }}
      />
    )
  }
  renderWithProviders(<Editor />)
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  const field = (name: string) => screen.getByRole("spinbutton", { name })
  fireEvent.change(field("X from stock corner (mm)"), {
    target: { value: "30" },
  })
  fireEvent.change(field("Y from stock corner (mm)"), {
    target: { value: "20" },
  })
  fireEvent.change(field("Width (mm)"), { target: { value: "121" } })
  fireEvent.change(field("Depth (mm)"), { target: { value: "80" } })
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  await screen.findByRole("alert")
  expect(changed).not.toHaveBeenCalled()

  fireEvent.change(field("Width (mm)"), { target: { value: "120" } })
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith({
      ...original,
      cutouts: [{ x: 30, y: 20, width: 120, depth: 80 }],
    })
  )
  fireEvent.change(field("Width (mm)"), { target: { value: "100" } })
  fireEvent.click(screen.getByRole("button", { name: "Save cut-out" }))
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith({
      ...original,
      cutouts: [{ x: 30, y: 20, width: 100, depth: 80 }],
    })
  )
  fireEvent.click(screen.getByRole("button", { name: "Remove cut-out" }))
  expect(changed).toHaveBeenLastCalledWith(original)
})
