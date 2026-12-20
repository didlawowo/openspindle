import { describe, expect, test } from "vitest"
import { kitForPlate } from "../fixtures/catalog"
import { createPlate, createPlateSetup } from "../plate/plate"
import type { Plate } from "../plate/plate"
import type { Stock } from "../stock/stock"
import { createTool } from "../tools/tool"
import type { Tool } from "../tools/tool"
import { newProbingOperation, PROBING_STRATEGIES } from "./strategies"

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

describe("newProbingOperation", () => {
  test("without a given name it names the operation after the strategy's label", () => {
    const plate = plateFixture()
    const { operation, preferredTools } = newProbingOperation(
      plate,
      probe,
      outsideCorner,
      kitForPlate(plate).probing!
    )
    expect(operation.name).toBe(outsideCorner.label)
    expect(operation.source.kind).toBe("probing")
    if (operation.source.kind !== "probing") return
    expect(operation.source.strategy).toBe(outsideCorner.id)
    expect(preferredTools.get(operation.source.probe)).toBe(probe.id)
  })

  test("a name the caller gives becomes the operation's name", () => {
    const plate = plateFixture()
    const { operation } = newProbingOperation(
      plate,
      probe,
      outsideCorner,
      kitForPlate(plate).probing!,
      "Coin extérieur"
    )
    expect(operation.name).toBe("Coin extérieur")
    // Only the name follows: the source is still the strategy's.
    if (operation.source.kind !== "probing") throw new Error()
    expect(operation.source.strategy).toBe(outsideCorner.id)
  })
})
