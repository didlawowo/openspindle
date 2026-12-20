import { fireEvent, render, screen, within } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { OptionSelect } from "@/components/option-select"
import { MachineCommandSchema } from "@/machine/contract"
import type { MachineCommand } from "@/machine/contract"
import { DeviceJogCard } from "./device-jog-card"

vi.mock("@/components/option-select", { spy: true })

const button = (name: string) => screen.getByRole("button", { name })
const steps = () =>
  within(screen.getByRole("group", { name: "Step" }))
    .getAllByRole("button")
    .map((item) => item.textContent)
const props = {
  limits: null,
  execute: vi.fn(),
  reason: () => null,
  allowed: (action: MachineCommand) =>
    MachineCommandSchema.safeParse(action).success,
}
const speeds = () => vi.mocked(OptionSelect).mock.lastCall![0].options

test("Device keeps five steps, three speeds and the last selected step when pressed again", () => {
  const execute = vi.fn()
  render(<DeviceJogCard {...props} execute={execute} />)
  expect(screen.getByText("Jog")).toBeInTheDocument()
  expect(screen.getByText("Speed")).toBeInTheDocument()
  expect(screen.getByRole("combobox", { name: "Jog speed" })).toHaveTextContent(
    "10%"
  )
  expect(speeds()).toEqual([
    { value: 5, label: "5%" },
    { value: 10, label: "10%" },
    { value: 25, label: "25%" },
  ])
  expect(steps()).toEqual(["0.010", "0.100", "1.000", "5.000", "10.000"])
  expect(button("1.000")).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(button("5.000"))
  fireEvent.click(button("5.000"))
  expect(button("5.000")).toHaveAttribute("aria-pressed", "true")
  for (const name of ["Jog X positive", "Jog Z negative", "Home all"]) {
    const pad = button(name)
    expect(pad).toHaveClass("size-12")
    expect(pad).toBeEnabled()
    if (name !== "Home all") expect(pad).toHaveAttribute("title", name)
    fireEvent.click(pad)
  }
  expect(execute.mock.calls).toEqual([
    [{ type: "jog", axis: "X", distance: 5, speedScale: 0.1 }],
    [{ type: "jog", axis: "Z", distance: -5, speedScale: 0.1 }],
    [{ type: "home" }],
  ])
})

test("keeps the endpoints of both jog ranges and removes values on either side", () => {
  const limits = {
    jogMinDistance: 0.1,
    jogMaxDistance: 5,
    jogMinSpeedScale: 0.1,
    jogMaxSpeedScale: 0.1,
    spindleRpmMin: 1,
    spindleRpmMax: 1000,
    overrideMin: 1,
    overrideMax: 100,
  }
  render(<DeviceJogCard {...props} limits={limits} />)
  expect(steps()).toEqual(["0.100", "1.000", "5.000"])
  expect(speeds()).toEqual([{ value: 10, label: "10%" }])
})

test("names the go-to destinations, sends their targets and explains refused moves", () => {
  const execute = vi.fn()
  const { rerender } = render(<DeviceJogCard {...props} execute={execute} />)
  expect(screen.getByText("Go to").id).toMatch(/-go-to$/)
  for (const [text, target] of [
    ["Clearance", "clearance"],
    ["Origin", "origin"],
    ["Anchor 1", "anchor1"],
    ["Anchor 2", "anchor2"],
  ]) {
    const move = button(text)
    expect(move).toHaveAttribute(
      "title",
      "Up to the clearance, then to " + text
    )
    fireEvent.click(move)
    expect(execute).toHaveBeenLastCalledWith({ type: "goTo", target })
  }
  rerender(
    <DeviceJogCard
      {...props}
      allowed={() => false}
      reason={(key, action) => {
        if (action?.type === "jog") return key + " " + action.axis
        if (key === "home" || key === "goTo") return key + " unavailable"
        return null
      }}
    />
  )
  expect(
    screen.getByRole("group", { name: "Home all unavailable" })
  ).toContainElement(button("Home all"))
  expect(button("Home all")).toBeDisabled()
  expect(button("Origin")).toHaveAttribute("title", "goTo unavailable")
  expect(button("Jog X negative")).toHaveAttribute("title", "jog X")
  expect(button("Jog Z positive")).toHaveAttribute("title", "jog Z")
  expect(button("Jog Z positive")).toBeDisabled()
})
