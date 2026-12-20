import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
import { AppearanceProvider } from "@/components/appearance-provider"
import { kitForPlate } from "@/domain/fixtures/catalog"
import { createPlate, createPlateSetup } from "@/domain/plate/plate"
import type { Plate } from "@/domain/plate/plate"
import { PROBING_STRATEGIES } from "@/domain/probing/strategies"
import type { Stock } from "@/domain/stock/stock"
import { createTool } from "@/domain/tools/tool"
import type { Tool } from "@/domain/tools/tool"
import { i18n } from "@/i18n/renderer"
import { renderWithProviders } from "@/test/harness"
import { StrategyChoice } from "./probing-picker"

const alu: Stock = {
  id: "alu",
  name: "Aluminium",
  material: "aluminium",
  width: 150,
  depth: 100,
  height: 5,
  color: "#888888",
}

/** A 2 mm 3D probe of the library. */
const probe: Tool = {
  ...createTool(),
  id: "probe",
  name: "3D probe",
  kind: "probe",
  diameter: 2,
  probe: { touch: "xyz", pointer: false },
}

/** A Z1 plate with its stock at bed X 20 Y 30 and the factory anchors. */
function plateFixture(): Plate {
  const setup = createPlateSetup({ stock: alu, stockSource: "assigned" })
  const bare = createPlate({
    ...setup,
    stockAnchor: [20, 30, setup.stockAnchor[2]],
    fixtures: [],
  })
  const kit = kitForPlate(bare)
  return {
    ...bare,
    name: "Aluminium",
    setup: { ...bare.setup, anchors: kit.factoryAnchors(null) },
  }
}

const outsideCorner = PROBING_STRATEGIES.find(
  ({ id }) => id === "outside-corner"
)!

/** Renders the strategy as the picker offers it, with its language set. */
async function renderChoice(
  language: "en" | "fr"
): Promise<ReturnType<typeof vi.fn>> {
  // jsdom has no matchMedia; the provider reads the system's appearance through it.
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({
    matches: false,
    media,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
  await i18n.changeLanguage(language)
  const onSelect = vi.fn()
  const plate = plateFixture()
  renderWithProviders(
    <AppearanceProvider>
      <StrategyChoice
        strategy={outsideCorner}
        plate={plate}
        kit={kitForPlate(plate)}
        library={[probe]}
        onSelect={onSelect}
      />
    </AppearanceProvider>
  )
  return onSelect
}

describe("StrategyChoice", () => {
  afterEach(() => void i18n.changeLanguage("en"))

  test("it shows the strategy's name in the interface's language and hands it on", async () => {
    const onSelect = await renderChoice("fr")
    const button = screen.getByRole("button", { name: /Coin extérieur/ })
    await userEvent.click(button)
    expect(button).toBeInTheDocument()
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(probe, "Coin extérieur")
  })

  test("it hands on the strategy's label where the interface shows English", async () => {
    const onSelect = await renderChoice("en")
    const button = screen.getByRole("button", { name: /Outside corner/ })
    await userEvent.click(button)
    expect(button).toBeInTheDocument()
    expect(onSelect).toHaveBeenCalledWith(probe, "Outside corner")
  })
})
