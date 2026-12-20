import { createServer } from "node:net"
import type { AddressInfo, Socket } from "node:net"
import { FakeAtcActuator } from "./atc-actuator.ts"
import type { AtcFault } from "./atc-actuator.ts"

/** One loopback TCP client, like the Raspberry Pi bridge (docs/atc-actuator.md). */
export function serveAtc(
  port: number,
  fault: AtcFault
): Promise<{
  port: number
  close: () => void
}> {
  const board = new FakeAtcActuator(fault)
  let client: Socket | null = null
  let boot = true
  const waiting = new Map<Socket, ReturnType<typeof setTimeout>>()
  const send = (lines: string[]) => {
    // Only an accepted client can start a move or send a command. Its close
    // handler stops the move before clearing client, so an idle tick with no
    // client cannot produce lines.
    for (const line of lines) (client as Socket).write(line + "\n")
  }
  const accept = (socket: Socket) => {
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
          else if (line.trim() === "BRIDGE RESET") send(board.reset())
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
    socket.on("close", () => {
      board.disconnect()
      client = null
      const next = waiting.entries().next().value
      if (next) {
        const [pending, timer] = next
        clearTimeout(timer)
        waiting.delete(pending)
        accept(pending)
      }
    })
  }
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy())
    if (!client) {
      accept(socket)
      return
    }
    waiting.set(
      socket,
      setTimeout(() => {
        waiting.delete(socket)
        socket.end("ERR - BRIDGE_BUSY\n")
      }, 1500)
    )
    socket.once("close", () => {
      clearTimeout(waiting.get(socket))
      waiting.delete(socket)
    })
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      const timer = setInterval(() => send(board.tick(Date.now())), 5)
      // The listen callback runs only after a successful TCP bind, not a pipe.
      const address = server.address() as AddressInfo
      resolve({
        port: address.port,
        close: () => {
          clearInterval(timer)
          board.disconnect()
          for (const [pending, timeout] of waiting) {
            clearTimeout(timeout)
            pending.destroy()
          }
          waiting.clear()
          client?.destroy()
          server.close()
        },
      })
    })
  })
}
