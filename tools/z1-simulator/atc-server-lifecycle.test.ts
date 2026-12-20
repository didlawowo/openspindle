import { EventEmitter } from "node:events"
import type * as Net from "node:net"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { serveAtc } from "./atc-server.ts"

const net = vi.hoisted(() => ({ createServer: vi.fn() }))
vi.mock("node:net", async (importOriginal) => {
  const actual = await importOriginal<typeof Net>()
  return {
    ...actual,
    default: { ...actual, createServer: net.createServer },
    createServer: net.createServer,
  }
})

class Client extends EventEmitter {
  setKeepAlive = vi.fn()
  setEncoding = vi.fn()
  write = vi.fn()
  end = vi.fn()
  destroy = vi.fn()
}

const listener = Object.assign(new EventEmitter(), {
  listen: vi.fn((_port: number, _host: string, ready: () => void) => ready()),
  address: vi.fn(() => ({ port: 4321, address: "127.0.0.1", family: "IPv4" })),
  close: vi.fn(),
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  vi.clearAllMocks()
  net.createServer.mockReturnValue(listener)
})

afterEach(() => {
  listener.removeAllListeners()
  vi.useRealTimers()
})

function connect() {
  const client = new Client()
  const accept = net.createServer.mock.calls[0][0] as (socket: Client) => void
  accept(client)
  return client
}

it("binds only loopback, keeps the accepted socket alive, and forwards timed replies", async () => {
  const server = await serveAtc(1234, "none")
  expect(listener.listen).toHaveBeenCalledWith(
    1234,
    "127.0.0.1",
    expect.any(Function)
  )
  expect(server.port).toBe(4321)
  const client = connect()
  try {
    expect(client.setKeepAlive).toHaveBeenCalledExactlyOnceWith(true, 1000)
    expect(client.setEncoding).toHaveBeenCalledExactlyOnceWith("ascii")
    expect(client.write).toHaveBeenCalledExactlyOnceWith(
      "HELLO atc-z1 fw=sim reset=poweron state=UNHOMED\n"
    )
    client.emit("data", "1 HOME\r\n")
    expect(client.write).toHaveBeenLastCalledWith("ACK 1 HOME\n")
    vi.advanceTimersByTime(195)
    expect(client.write).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5)
    expect(client.write).toHaveBeenLastCalledWith("DONE 1 HOME pos=0\n")
    client.emit("error", new Error("disconnected"))
    expect(client.destroy).toHaveBeenCalledOnce()
  } finally {
    server.close()
  }
  expect(client.destroy).toHaveBeenCalledTimes(2)
  expect(listener.close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it("hands the connection to the first live waiter and cancels abandoned or promoted timeouts", async () => {
  const server = await serveAtc(0, "none")
  try {
    const active = connect()
    const abandoned = connect()
    const next = connect()
    const last = connect()
    expect(vi.getTimerCount()).toBe(4)
    abandoned.emit("close")
    expect(vi.getTimerCount()).toBe(3)
    vi.advanceTimersByTime(1499)
    expect(next.end).not.toHaveBeenCalled()
    expect(last.end).not.toHaveBeenCalled()
    active.emit("close")
    expect(next.setEncoding).toHaveBeenCalledWith("ascii")
    expect(next.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(2)
    vi.advanceTimersByTime(1)
    expect(last.end).toHaveBeenCalledExactlyOnceWith("ERR - BRIDGE_BUSY\n")
    expect(next.end).not.toHaveBeenCalled()
    expect(abandoned.end).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)
    const pending = connect()
    server.close()
    expect(pending.destroy).toHaveBeenCalledOnce()
    expect(next.destroy).toHaveBeenCalledOnce()
    expect(last.destroy).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    // The active client's close event can arrive after server.close().
    next.emit("close")
    expect(pending.setEncoding).not.toHaveBeenCalled()
  } finally {
    vi.clearAllTimers()
  }
})

it("rejects a failed listen and can close a server without a client", async () => {
  const error = new Error("EADDRINUSE")
  listener.listen.mockImplementationOnce(() => {
    listener.emit("error", error)
  })
  await expect(serveAtc(4321, "none")).rejects.toBe(error)
  const server = await serveAtc(0, "none")
  const client = connect()
  expect(() => client.emit("close")).not.toThrow()
  server.close()
  expect(client.destroy).not.toHaveBeenCalled()
  expect(listener.close).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
