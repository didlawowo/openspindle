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
  expect(screen.getByText("Through-cutouts")).toBeVisible()
  expect(screen.queryByRole("spinbutton")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  const field = (name: string) => screen.getByRole("spinbutton", { name })
  const width = field("Width (mm)")
  expect(width).toHaveValue(75)
  expect(field("Depth (mm)")).toHaveValue(50)
  expect(width).toHaveAttribute("aria-invalid", "false")
  expect(width.closest("[data-slot=field]")).toHaveAttribute(
    "data-invalid",
    "false"
  )
  expect(screen.queryByRole("button", { name: "Remove cut-out" })).toBeNull()
  fireEvent.change(width, { target: { value: "" } })
  expect(width).toHaveValue(null)
  expect(width).toHaveAttribute("value", "")
  fireEvent.change(field("X from stock corner (mm)"), {
    target: { value: "30" },
  })
  fireEvent.change(field("Y from stock corner (mm)"), {
    target: { value: "20" },
  })
  fireEvent.change(field("Width (mm)"), { target: { value: "121" } })
  fireEvent.change(field("Depth (mm)"), { target: { value: "80" } })
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The cut-out must stay inside the stock."
  )
  expect(width).toHaveAttribute("aria-invalid", "true")
  expect(width.closest("[data-slot=field]")).toHaveAttribute(
    "data-invalid",
    "true"
  )
  expect(changed).not.toHaveBeenCalled()

  fireEvent.change(field("Width (mm)"), { target: { value: "120" } })
  fireEvent.click(screen.getByRole("button", { name: "Add cut-out" }))
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith({
      ...original,
      cutouts: [{ x: 30, y: 20, width: 120, depth: 80 }],
    })
  )
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.change(field("Width (mm)"), { target: { value: "100" } })
  fireEvent.click(screen.getByRole("button", { name: "Save cut-out" }))
  await waitFor(() =>
    expect(changed).toHaveBeenLastCalledWith({
      ...original,
      cutouts: [{ x: 30, y: 20, width: 100, depth: 80 }],
    })
  )
  expect(screen.getByLabelText("Width (mm)")).toHaveValue(100)
  fireEvent.click(screen.getByRole("button", { name: "Remove cut-out" }))
  expect(changed).toHaveBeenLastCalledWith(original)
})

test("editing and removing a second cut preserve the first", async () => {
  const first = { x: 1, y: 2, width: 10, depth: 20 }
  const second = { x: 30, y: 40, width: 20, depth: 10 }
  const changed = vi.fn()
  const stock = { ...original, cutouts: [first, second] }
  renderWithProviders(<CutoutFields stock={stock} onChange={changed} />)
  fireEvent.change(screen.getAllByLabelText("Width (mm)")[1], {
    target: { value: "42" },
  })
  fireEvent.click(screen.getAllByText("Save cut-out")[1])
  await waitFor(() =>
    expect(changed).toHaveBeenCalledWith({
      ...stock,
      cutouts: [first, { ...second, width: 42 }],
    })
  )
  fireEvent.click(screen.getAllByText("Remove cut-out")[1])
  expect(changed).toHaveBeenLastCalledWith({ ...stock, cutouts: [first] })
})

test("at 32 cuts only adding is disabled", () => {
  const stock = {
    ...original,
    cutouts: Array.from({ length: 32 }, () => ({
      x: 1,
      y: 2,
      width: 3,
      depth: 4,
    })),
  }
  renderWithProviders(<CutoutFields stock={stock} onChange={vi.fn()} />)
  expect(screen.getByText("Add cut-out")).toBeDisabled()
  expect(screen.getAllByText("Remove cut-out")[31]).toBeEnabled()
})

test("a disabled editor cannot start a cut", () => {
  renderWithProviders(
    <CutoutFields stock={original} disabled onChange={vi.fn()} />
  )
  expect(screen.getByText("Add cut-out")).toBeDisabled()
})

test("a replacement cut discards the previous cut's invalid draft", async () => {
  const cut = { x: 30, y: 20, width: 120, depth: 80 }
  function Editor() {
    const [saved, setSaved] = useState(cut)
    return (
      <>
        <CutoutFields
          stock={{ ...original, cutouts: [saved] }}
          onChange={vi.fn()}
        />
        <button onClick={() => setSaved({ ...cut, width: 60 })}>
          Restore cut
        </button>
      </>
    )
  }
  renderWithProviders(<Editor />)
  fireEvent.change(screen.getByLabelText("Width (mm)"), {
    target: { value: "121" },
  })
  fireEvent.click(screen.getByText("Save cut-out"))
  await screen.findByRole("alert")
  fireEvent.click(screen.getByText("Restore cut"))
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByLabelText("Width (mm)")).toHaveValue(60)
})
