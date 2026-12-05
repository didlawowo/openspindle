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

it("serves fragmented and batched lines, resets and stops on disconnect", async () => {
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
        expect.stringMatching(/^DONE 5 STATUS state=UNHOMED .* motor=off fault=none$/),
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
