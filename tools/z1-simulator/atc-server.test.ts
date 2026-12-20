import { createConnection } from "node:net"
import { expect, it, vi } from "vitest"
import { serveAtc } from "./atc-server.ts"

function connect(port: number) {
  const socket = createConnection({ port, host: "127.0.0.1" })
  const replies: string[] = []
  let pending = ""
  socket.setEncoding("ascii")
  socket.on("data", (chunk: string) => {
    pending += chunk
    const lines = pending.split("\n")
    pending = lines.pop() ?? ""
    replies.push(...lines)
  })
  return {
    socket,
    read: async (count: number) => {
      await vi.waitFor(
        () => expect(replies.length).toBeGreaterThanOrEqual(count),
        { timeout: 3000 }
      )
      return replies.splice(0, count)
    },
  }
}

it("frames lines, resets and stops on disconnect", async () => {
  const server = await serveAtc(0, "none")
  const first = connect(server.port)
  const second = connect(server.port)
  try {
    expect(await first.read(1)).toEqual([
      "HELLO atc-z1 fw=sim reset=poweron state=UNHOMED",
    ])
    first.socket.write("1 PI")
    first.socket.write("NG\r\n" + "x".repeat(97) + "\n2 PING\n")
    expect(await first.read(3)).toEqual([
      "DONE 1 PING atc-z1 fw=sim",
      "ERR - LINE_TOO_LONG",
      "DONE 2 PING atc-z1 fw=sim",
    ])
    expect(await second.read(1)).toEqual(["ERR - BRIDGE_BUSY"])
    first.socket.write("BRIDGE RESET\n")
    expect(await first.read(1)).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
    ])
    first.socket.write("3 SET speed 10\n4 HOME\n")
    expect(await first.read(2)).toEqual(["DONE 3 SET speed=10", "ACK 4 HOME"])
    const next = connect(server.port)
    try {
      next.socket.write("5 STATUS\n")
      first.socket.destroy()
      expect(await next.read(1)).toEqual([
        expect.stringMatching(
          /^DONE 5 STATUS state=UNHOMED .* motor=off fault=none$/
        ),
      ])
    } finally {
      next.socket.destroy()
    }
    await expect(serveAtc(server.port, "none")).rejects.toMatchObject({
      code: "EADDRINUSE",
    })
  } finally {
    first.socket.destroy()
    second.socket.destroy()
    server.close()
  }
}, 10000)

it("accepts a line of exactly 96 bytes and sends completion without another command", async () => {
  const server = await serveAtc(0, "none")
  const connection = connect(server.port)
  try {
    expect(await connection.read(1)).toEqual([
      "HELLO atc-z1 fw=sim reset=poweron state=UNHOMED",
    ])
    connection.socket.write("1 PING".padEnd(96) + "\n2 HOME\n")
    expect(await connection.read(3)).toEqual([
      "DONE 1 PING atc-z1 fw=sim",
      "ACK 2 HOME",
      "DONE 2 HOME pos=0",
    ])
    connection.socket.write("5 OPEN\n")
    expect(await connection.read(2)).toEqual([
      "ACK 5 OPEN",
      "DONE 5 OPEN pos=800",
    ])
    connection.socket.write("BRIDGE RESET".padEnd(97) + "\n3 STATUS\n")
    expect(await connection.read(2)).toEqual([
      "ERR - LINE_TOO_LONG",
      "DONE 3 STATUS state=OPEN pos=800 target=800 home=0 open_sensor=0 motor=on fault=none",
    ])
    connection.socket.write("   BRIDGE RESET   \n4 P\rING\n")
    expect(await connection.read(2)).toEqual([
      "HELLO atc-z1 fw=sim reset=external state=UNHOMED",
      "DONE 4 PING atc-z1 fw=sim",
    ])
    connection.socket.write("3 STATUS\n")
    expect(await connection.read(1)).toEqual([
      "DONE 3 STATUS state=UNHOMED pos=0 target=0 home=0 open_sensor=0 motor=off fault=none",
    ])
  } finally {
    connection.socket.destroy()
    server.close()
  }
})

it("applies the selected fault and closes both active and waiting clients", async () => {
  const server = await serveAtc(0, "home-stuck")
  const first = connect(server.port)
  const second = connect(server.port)
  const firstClosed = new Promise((resolve) =>
    first.socket.once("close", resolve)
  )
  const secondClosed = new Promise((resolve) =>
    second.socket.once("close", resolve)
  )
  try {
    expect(await first.read(1)).toEqual([
      "HELLO atc-z1 fw=sim reset=poweron state=UNHOMED",
    ])
    first.socket.write("1 HOME\n")
    expect(await first.read(3)).toEqual([
      "ACK 1 HOME",
      "ERR 1 SWITCH_STUCK pos=100",
      "EVT FAULT SWITCH_STUCK",
    ])
    server.close()
    await Promise.all([firstClosed, secondClosed])
  } finally {
    first.socket.destroy()
    second.socket.destroy()
  }
})
