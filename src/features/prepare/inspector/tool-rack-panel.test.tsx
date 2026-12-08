import { fireEvent, screen } from "@testing-library/react"
import { expect, test } from "vitest"
import { useWorkspace } from "@/app/workspace/workspace-context"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import { createTool } from "@/domain/tools/tool"
import { renderWithProviders, testStores } from "@/test/harness"
import { ToolRackPanel } from "./tool-rack-panel"

function Panel() {
  const plate = useWorkspace((state) => state.plates[0])
  return <ToolRackPanel plate={plate} />
}

test("the rack panel edits the model without machine calls", () => {
  const stores = testStores()
  const tool = { ...createTool(), name: "Test tool" }
  const plate = createPlate(
    createPlateSetup({ stock: null, stockSource: "unspecified" })
  )
  stores.workspace.dispatch({ type: "library.tools", tools: [tool] })
  stores.workspace.dispatch({ type: "plates.add", plates: [plate] })
  const { host } = renderWithProviders(<Panel />, { stores })
  fireEvent.click(
    screen.getByRole("button", { name: "Configure example tool rack" })
  )
  expect(stores.workspace.state.plates[0].setup.toolRack?.slots).toHaveLength(4)
  expect(
    screen.getByText("Tool rack (machine coordinates, mm)")
  ).toBeInTheDocument()
  expect(screen.getByText("Slot 4", { exact: true })).toBeInTheDocument()
  const coordinate = screen.getByRole("textbox", { name: "Slot 2 position X" })
  fireEvent.change(coordinate, { target: { value: "-110" } })
  fireEvent.blur(coordinate)
  expect(
    stores.workspace.state.plates[0].setup.toolRack?.slots[1].position[0]
  ).toBe(-110)
  expect(
    screen.getByRole("combobox", { name: "Slot 2 tool" })
  ).toBeInTheDocument()
  fireEvent.click(
    screen.getByRole("button", { name: "Remove rack from model" })
  )
  expect(stores.workspace.state.plates[0].setup.toolRack).toBeNull()
  expect(host.machine.current().execute).not.toHaveBeenCalled()
  expect(host.machine.current().run).not.toHaveBeenCalled()
})
