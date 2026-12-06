import { describe, expect, test } from "vitest"
import { DEFAULT_KIT } from "./catalog"
import { Z1_TOOL_RACK } from "./makera-z1/tool-rack"
import { assignRackSlot, ToolRackSchema, validateRack } from "./tool-rack"
import type { ToolRack } from "./tool-rack"
import { rackBoxes, rackDiagnostics } from "./rack-diagnostics"
import { createPlate, createPlateSetup } from "../plate/plate"
import type { Plate } from "../plate/plate"
import { boxModel } from "./definitions"
import type { FixtureInstance } from "./definitions"
import { createTool } from "../tools/tool"
import { applyCommand } from "../workspace/workspace"
import type { WorkspaceState, WorkspaceCommand } from "../workspace/workspace"
import {
  ProjectProfileSchema,
  projectProfileOf,
} from "../workspace/project-profile"
import { compilePlate } from "../compile/compile"

const tool = { ...createTool(), id: "cutter-a", name: "Cutter A" }
const otherTool = { ...createTool(), id: "cutter-b", name: "Cutter B" }
const library = [tool, otherTool]
const kit = DEFAULT_KIT
const rack: ToolRack = {
  slots: [
    { position: [-180, -170, -76.54], toolId: null },
    { position: [-150, -170, -76.54], toolId: null },
    { position: [-120, -170, -76.54], toolId: null },
    { position: [-90, -170, -76.54], toolId: null },
  ],
  slotSize: [10, 12, 8],
  approachHeight: -60,
  clearanceDirection: "+Y",
  safeTravelHeight: -4,
}
const anchors = kit.factoryAnchors(null)
anchors.anchors[0].machinePosition = [-200, -200]

function plate(id: string, deviceId: string | null = null): Plate {
  return {
    ...createPlate(
      createPlateSetup({
        stock: null,
        stockSource: "unspecified",
        fixtures: [],
        deviceId,
      })
    ),
    id,
  }
}

function workspace(): WorkspaceState {
  const plates = [plate("a"), plate("b"), plate("c", "another")]
  return {
    plates,
    selectedPlateId: "a",
    tools: library,
    stocks: [],
    defaultToolId: tool.id,
    defaultStockId: null,
    project: {
      name: "Test",
      fileName: "test.stpnc",
      profile: projectProfileOf(plates),
    },
    heightMaps: {},
    ruleSettings: {},
  }
}

function dispatch(state: WorkspaceState, command: WorkspaceCommand) {
  const result = applyCommand(state, command)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe("rack model", () => {
  test("the kit offers four empty example slots and explicit clearance data", () => {
    expect(kit.toolRack).toEqual(Z1_TOOL_RACK)
    expect(Z1_TOOL_RACK).toEqual({
      slots: [
        { position: [-160, -20, -80], toolId: null },
        { position: [-130, -20, -80], toolId: null },
        { position: [-100, -20, -80], toolId: null },
        { position: [-70, -20, -80], toolId: null },
      ],
      approachHeight: -60,
      clearanceDirection: "-Y",
      safeTravelHeight: -3,
      slotSize: [20, 20, 15],
    })
    const validated = validateRack(Z1_TOOL_RACK)
    expect(validated).toEqual({ ok: true, value: Z1_TOOL_RACK })
    expect(validateRack(null)).toEqual({ ok: true, value: null })
  })

  test("invalid coordinates, dimensions, direction and slot count are refused", () => {
    const slot = rack.slots[0]
    for (const invalid of [
      { ...rack, slots: [] },
      { ...rack, slots: Array(33).fill(slot) },
      { ...rack, slots: [{ ...slot, position: [0, Infinity, 0] }] },
      { ...rack, slotSize: [0, 1, 1] },
      { ...rack, slotSize: [1, -1, 1] },
      { ...rack, slotSize: [1, 1, 0] },
      { ...rack, clearanceDirection: "Z" },
      { ...rack, approachHeight: Infinity },
      { ...rack, safeTravelHeight: NaN },
    ]) {
      expect(ToolRackSchema.safeParse(invalid).success).toBe(false)
    }
    const single = ToolRackSchema.safeParse({ ...rack, slots: [slot] })
    const full = ToolRackSchema.safeParse({
      ...rack,
      slots: Array(32).fill(slot),
    })
    expect(single.success).toBe(true)
    expect(full.success).toBe(true)
    expect(validateRack({ ...rack, slotSize: [0, 1, 1] }).ok).toBe(false)
  })

  test("assignment changes only its one-based slot, supports clearing, and never mutates the input", () => {
    const assigned = assignRackSlot(rack, 2, tool.id, library)
    expect(assigned).toEqual({
      ok: true,
      value: {
        ...rack,
        slots: [
          rack.slots[0],
          { ...rack.slots[1], toolId: tool.id },
          rack.slots[2],
          rack.slots[3],
        ],
      },
    })
    if (!assigned.ok) throw new Error(assigned.error)
    expect(rack.slots[1].toolId).toBeNull()
    expect(assignRackSlot(assigned.value, 2, tool.id, library)).toEqual({
      ok: true,
      value: assigned.value,
    })
    expect(assignRackSlot(assigned.value, 2, null, [])).toEqual({
      ok: true,
      value: rack,
    })
    for (const invalid of [0, 5, 1.5])
      expect(assignRackSlot(rack, invalid, tool.id, library)).toEqual({
        ok: false,
        error: "The rack slot does not exist.",
      })
    expect(assignRackSlot(rack, 1, "unknown", library)).toEqual({
      ok: false,
      error: "The tool is not in the library.",
    })
  })

  test("workspace commands keep a device's rack on every plate and save it with the profile", () => {
    const before = workspace()
    const configure = { type: "rack.configure", plateId: "a", rack } as const
    const assign = {
      type: "rack.assign",
      plateId: "b",
      slot: 4,
      toolId: otherTool.id,
    } as const
    expect(applyCommand(before, assign)).toEqual({
      ok: false,
      error: "Configure the rack first.",
    })
    expect(applyCommand(before, { ...configure, plateId: "gone" })).toEqual({
      ok: false,
      error: "This plate has no rack kit.",
    })
    expect(
      applyCommand(before, {
        ...configure,
        rack: { ...rack, slotSize: [0, 1, 1] },
      }).ok
    ).toBe(false)
    const configured = dispatch(before, configure)
    expect(configured.plates[0].setup.toolRack).toEqual(rack)
    expect(configured.plates[1].setup.toolRack).toEqual(rack)
    expect(configured.plates[2]).toBe(before.plates[2])
    expect(before.plates[0].setup.toolRack).toBeUndefined()
    const next = dispatch(configured, assign)
    expect(next.plates[0].setup.toolRack?.slots[3].toolId).toBe(otherTool.id)
    expect(next.plates[1].setup.toolRack).toEqual(next.plates[0].setup.toolRack)
    expect(next.project.profile.toolRacks?.[""]).toEqual(
      next.plates[0].setup.toolRack
    )
    expect(ProjectProfileSchema.parse(next.project.profile)).toEqual(
      next.project.profile
    )
    expect(dispatch(next, assign)).toBe(next)
    expect(applyCommand(next, { ...assign, slot: 9 }).ok).toBe(false)
    const added = dispatch(next, { type: "plates.add", plates: [plate("d")] })
    expect(added.plates.at(-1)?.setup.toolRack).toEqual(
      next.plates[0].setup.toolRack
    )
    const removed = dispatch(next, { ...configure, rack: null })
    expect(removed.plates[0].setup.toolRack).toBeNull()
    expect(removed.project.profile.toolRacks?.[""]).toBeNull()
  })

  test("switching devices does not carry a rack to another device and switching back restores it", () => {
    const configured = dispatch(workspace(), {
      type: "rack.configure",
      plateId: "a",
      rack,
    })
    const select = {
      type: "plates.useProfile",
      deviceId: "another",
      anchors: null,
      bedSetupId: "bed",
      bedSetups: {},
      fixtures: [],
    } as const
    const switched = dispatch(configured, select)
    expect(switched.plates[0].setup.toolRack).toBeUndefined()
    expect(switched.plates[0].setup.deviceId).toBe("another")
    const restored = dispatch(switched, { ...select, deviceId: null })
    expect(restored.plates[0].setup.toolRack).toEqual(rack)
    expect(restored.plates[1].setup.toolRack).toEqual(rack)
  })
})

describe("rack registration and diagnostics", () => {
  const base = plate("a")
  const setup: Plate["setup"] = {
    ...base.setup,
    anchors,
    workOrigin: [0, 0, 0],
    toolRack: rack,
  }

  test("the registered envelope is independent of the program's work zero", () => {
    expect(rackBoxes(base.setup, kit)).toEqual([])
    const boxes = rackBoxes(setup, kit)
    expect(boxes).toHaveLength(4)
    expect(boxes[0]).toEqual({
      min: [15, 24, 6.83],
      max: [25, 36, 14.83],
      toolId: null,
    })
    expect(boxes[3].min).toEqual([105, 24, 6.83])
    const shifted = rackBoxes({ ...setup, workOrigin: [5, 10, 0] }, kit)
    expect(shifted).toEqual(boxes)
    const factory = rackBoxes({ ...setup, anchors: null }, kit)
    expect(factory[0].min[0]).toBeCloseTo(7.4)
    expect(factory[0].min[1]).toBeCloseTo(18.3)
  })

  test("missing library tools get an actionable warning, assigned or unresolved tools do not", () => {
    const used: Plate = {
      ...base,
      setup,
      tools: [
        { number: 7, toolId: tool.id },
        { number: 8, toolId: otherTool.id },
        { number: 9, toolId: null },
        { number: 10, toolId: "deleted" },
      ],
    }
    const withoutRack = { ...used, setup: base.setup }
    expect(rackDiagnostics(withoutRack, kit, library)).toEqual([])
    const assigned = assignRackSlot(rack, 2, otherTool.id, library)
    if (!assigned.ok) throw new Error(assigned.error)
    const configured = {
      ...used,
      setup: { ...setup, toolRack: assigned.value },
    }
    const expected = [
      {
        severity: "warning",
        code: "tool-not-in-rack",
        message: "T7 (Cutter A) is not in the tool rack.",
        subject: { kind: "tool", number: 7 },
        fix: { kind: "assign-rack" },
      },
    ]
    expect(rackDiagnostics(configured, kit, library)).toEqual(expected)
    expect(compilePlate(configured, library).diagnostics).toEqual(expected)
    const complete = assignRackSlot(assigned.value, 1, tool.id, library)
    if (!complete.ok) throw new Error(complete.error)
    const fullyAssigned = {
      ...configured,
      setup: { ...setup, toolRack: complete.value },
    }
    expect(rackDiagnostics(fullyAssigned, kit, library)).toEqual([])
  })

  test("slot boxes mark stock and rotary conflicts but not a disabled fixture", () => {
    const fixture: FixtureInstance = {
      id: "rotary",
      definition: {
        id: "rotary",
        name: "Rotary",
        kind: "rotary",
        color: "#888888",
        defaultEnabled: true,
        defaultPosition: [0, 0, 0],
        defaultRotation: [0, 0, 0],
        model: boxModel(4, 4, 4),
      },
      enabled: true,
      position: [20, 30, 8],
      rotation: [0, 0, 0],
    }
    const stocked: Plate = {
      ...base,
      setup: {
        ...setup,
        stock: {
          id: "stock",
          name: "Stock",
          material: "aluminium",
          width: 2,
          depth: 2,
          height: 2,
          color: "#888888",
        },
        stockAnchor: [20, 30, 8],
        fixtures: [fixture],
      },
    }
    const warning = rackDiagnostics(stocked, kit, library)
    expect(warning).toEqual([
      {
        severity: "warning",
        code: "rack-collision",
        message: "Rack slot 1 overlaps Rotary, stock.",
        subject: { kind: "plate" },
        places: [{ kind: "area", min: [15, 24, 6.83], max: [25, 36, 14.83] }],
        fix: { kind: "assign-rack" },
      },
    ])
    const disabled: Plate = {
      ...stocked,
      setup: {
        ...stocked.setup,
        fixtures: [{ ...fixture, enabled: false }],
        stockAnchor: [0, 0, 0],
      },
    }
    expect(rackDiagnostics(disabled, kit, library)).toEqual([])
    const noStock = { ...stocked, setup: { ...stocked.setup, stock: null } }
    const [collision] = rackDiagnostics(noStock, kit, library)
    expect(collision.message).toBe("Rack slot 1 overlaps Rotary.")
  })
})
