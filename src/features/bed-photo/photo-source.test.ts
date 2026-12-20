import { describe, expect, test, vi } from "vitest"
import type { MachineCamera } from "@/domain/fixtures/fixture-kit"
import type { MachineHost } from "@/platform/host"
import { fakeHost } from "@/test/harness"
import { CameraSilentError } from "./camera-frames"
import * as decoder from "./camera-frames"
import { photoSource } from "./photo-source"

const lens: MachineCamera = {
  position: [-60, 0, 90],
  target: [50, 0, 0],
  fov: 45,
  aspect: 4 / 3,
}

describe("the bed photo source", () => {
  test("simulated photos never open a camera stream and use the reported Y", async () => {
    const machine = fakeHost().machine.current()
    const source = photoSource(machine, lens, {
      stock: { min: [20, 20, 0], max: [80, 60, 5] },
      solids: [],
    })
    await source.ready()
    const capture = await source.next()
    const first = await capture(40)
    const second = await capture(80)
    expect(source.camera.shade).toBeDefined()
    expect(
      first.data.some((value, index) => value !== second.data[index])
    ).toBe(true)
    source.stop()
    expect(machine.watchCamera).not.toHaveBeenCalled()
  })

  test("a real machine requires a frame before moving and reads the fifth frame after a stop", async () => {
    const machine = fakeHost().machine.current()
    let emit!: Parameters<MachineHost["watchCamera"]>[0]
    const stop = vi.fn()
    machine.watchCamera = vi.fn((listener) => {
      emit = listener
      return stop
    })
    const jpeg = (byte: number) => Uint8Array.of(byte)
    const expected = { width: 1, height: 1, data: new Uint8ClampedArray(4) }
    const decode = vi.spyOn(decoder, "decodePhoto").mockResolvedValue(expected)
    try {
      const source = photoSource(machine, lens, null)
      expect(source.camera).toBe(lens)
      expect(machine.watchCamera).toHaveBeenCalledTimes(1)
      const ready = source.ready()
      emit({ kind: "frame", jpeg: jpeg(1), receivedAt: 0 })
      await ready
      const waiting = source.next()
      for (let index = 1; index <= 5; index++)
        emit({ kind: "frame", jpeg: jpeg(index), receivedAt: index })
      const capture = await waiting
      expect(decode).not.toHaveBeenCalled()
      expect(await capture(103)).toBe(expected)
      expect(decode).toHaveBeenCalledExactlyOnceWith(jpeg(5))
      source.stop()
      expect(stop).toHaveBeenCalledTimes(1)
    } finally {
      decode.mockRestore()
    }
  })

  test("a silent real camera fails before it can move after twenty seconds", async () => {
    vi.useFakeTimers()
    try {
      const source = photoSource(fakeHost().machine.current(), lens, null)
      const ready = source.ready()
      const settled = vi.fn()
      void ready.catch(settled)
      await vi.advanceTimersByTimeAsync(19999)
      expect(settled).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toHaveBeenCalledWith(expect.any(CameraSilentError))
      source.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
