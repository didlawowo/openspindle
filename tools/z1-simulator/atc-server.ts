import { createServer } from "node:net"
import type { Socket } from "node:net"
import { FakeAtcActuator } from "./atc-actuator.ts"
import type { AtcFault } from "./atc-actuator.ts"

/** One loopback TCP client, like the Raspberry Pi bridge (docs/atc-actuator.md). */
export function serveAtc(port: number, fault: AtcFault): Promise<{
  port: number
  close: () => void
}> {
  const board = new FakeAtcActuator(fault)
  let client: Socket | null = null
  let boot = true
  const send = (lines: string[]) => {
    for (const line of lines) client?.write(line + "\n")
  }
  const server = createServer((socket) => {
    if (client) {
      socket.end("ERR - BRIDGE_BUSY\n")
      return
    }
    client = socket
    socket.setKeepAlive(true, 1000)
    socket.setEncoding("ascii")
    if (boot) {
      boot = false
      send([board.greeting()])
    }
    let line = ""
    let overflow = false
    socket.on("data", (chunk: string) => {
      for (const c of chunk) {
        if (c === "\r") continue
        if (c === "\n") {
          if (overflow) send(["ERR - LINE_TOO_LONG"])
          else if (line === "BRIDGE RESET") send(board.reset())
          else send(board.receive(line, Date.now()))
          line = ""
          overflow = false
        } else if (line.length < 96) {
          line += c
        } else {
          overflow = true
        }
      }
    })
    socket.on("error", () => socket.destroy())
    socket.on("close", () => {
      if (client !== socket) return
      board.disconnect()
      client = null
    })
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      const timer = setInterval(() => send(board.tick(Date.now())), 5)
      const address = server.address()
      if (!address || typeof address === "string") throw new Error("ATC TCP address unavailable")
      resolve({
        port: address.port,
        close: () => {
          clearInterval(timer)
          board.disconnect()
          client?.destroy()
          server.close()
        },
      })
    })
  })
}
