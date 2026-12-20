#!/usr/bin/env python3
"""Serial-to-TCP bridge for the ATC actuator, run on the Raspberry Pi it is plugged into.

The bridge keeps the ESP32's serial port open, so the board no longer reboots on
every connection, and relays the protocol's lines (docs/atc-actuator.md) between
the board and one TCP client at a time.

When the client goes away (closed, reset, or silent past the TCP keepalive), the
bridge asks the board for its state with a reserved id and sends STOP only if it
is moving. The serial link keeps lines in order, so that question always comes
after the client's last command, even one sent a moment before it vanished. The
bridge does nothing else on its own: no STOP at rest, no closing of an open collet.

Lines reserved for the bridge, alone on their line and never sent to the board:
  BRIDGE RESET   reboots the ESP32 through its EN pin (RTS line), like its button.

Modes:
  --dry-run      prints the configuration and checks the port exists, opening nothing.
  (default)      TCP bridge, one client at a time.
"""

from __future__ import annotations

import argparse
import os
import signal
import socket
import sys
import threading
import time
from datetime import datetime

try:
    import serial
except ImportError:
    print("ERROR: pyserial is missing (pip install pyserial==3.5)", file=sys.stderr)
    sys.exit(2)

DEFAULT_SERIAL = "/dev/serial/by-id/usb-Silicon_Labs_CP2102_USB_to_UART_Bridge_Controller_0001-if00-port0"
DEFAULT_PORT = 2230
RETRY_S = 2.0
LINE_MAX = 256  # longer than any protocol line (96); longer input is dropped
BRIDGE_ID = "999999999"  # reserved command id, never forwarded to the client
STATUS_WAIT_S = 1.0
SEND_TIMEOUT_S = 2.0
SLOT_WAIT_S = 1.5  # a client arriving while the previous one's departure is handled waits
MOVING_STATES = ("state=HOMING", "state=OPENING", "state=CLOSING")


def log(prefix: str, message: str) -> None:
    stamp = datetime.now().astimezone().isoformat(timespec="seconds")
    print(f"{stamp} {prefix}: {message}", flush=True)


def keepalive(conn: socket.socket) -> None:
    """Detects a client that vanished without closing (sleep, Wi-Fi lost) within seconds."""
    conn.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    # About 3 s: a move can end before it is noticed (docs/atc-actuator.md).
    for name, value in (("TCP_KEEPIDLE", 1), ("TCP_KEEPINTVL", 1), ("TCP_KEEPCNT", 2)):
        if hasattr(socket, name):
            conn.setsockopt(socket.IPPROTO_TCP, getattr(socket, name), value)
    if hasattr(socket, "TCP_USER_TIMEOUT"):
        conn.setsockopt(socket.IPPROTO_TCP, getattr(socket, "TCP_USER_TIMEOUT"), 3000)
    conn.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    conn.settimeout(SEND_TIMEOUT_S)


class Bridge:
    def __init__(self, device: str) -> None:
        self.device = device
        self.ser: serial.Serial | None = None
        self.write_lock = threading.Lock()
        # The slot is held from a client's arrival until its departure has been handled,
        # so a new client cannot start a move the departure check would then stop.
        self.slot = threading.Lock()
        self.client: socket.socket | None = None
        self.stopping = False  # set on SIGTERM: shutdown() handles the departure itself
        self.reply_verb = ""  # verb the bridge waits for under BRIDGE_ID
        self.reply_line: str | None = None
        self.reply_event = threading.Event()

    # ------------------------------------------------------------ serial

    def open_serial(self) -> None:
        while True:
            try:
                self.ser = serial.Serial(self.device, 115200, timeout=0.2, exclusive=True)
                log("OK", f"serial port open: {self.device}")
                return
            except (serial.SerialException, OSError) as exc:
                log("WARN", f"serial port unavailable ({exc}), retrying in {RETRY_S:.0f} s")
                time.sleep(RETRY_S)

    def write_serial(self, data: bytes) -> bool:
        with self.write_lock:
            ser = self.ser
            if ser is None:
                return False
            try:
                ser.write(data)
                return True
            except (serial.SerialException, OSError) as exc:
                log("ERROR", f"cannot write to the serial port: {exc}")
                return False

    def reset_board(self) -> bool:
        with self.write_lock:
            ser = self.ser
            if ser is None:
                log("ERROR", "reset requested but the serial port is not open")
                return False
            log("OK", "ESP32 reboot requested by the client")
            try:
                # The board pulls EN low only with RTS active and DTR idle; Linux raises both on open.
                ser.dtr = False
                ser.rts = True
                time.sleep(0.1)
                ser.rts = False
                return True
            except (serial.SerialException, OSError) as exc:
                log("ERROR", f"cannot reset the board: {exc}")
                return False

    def serial_reader(self) -> None:
        """Reads the board continuously and relays each line to the client, if any."""
        buffer = b""
        while True:
            if self.ser is None:
                buffer = b""
                self.open_serial()
            ser = self.ser
            assert ser is not None
            try:
                chunk = ser.read(256)
            except (serial.SerialException, OSError) as exc:
                log("ERROR", f"serial port lost: {exc}")
                try:
                    ser.close()
                except (serial.SerialException, OSError):
                    pass
                self.ser = None
                continue
            if not chunk:
                continue
            buffer += chunk
            while b"\n" in buffer:
                raw, buffer = buffer.split(b"\n", 1)
                self.on_board_line(raw)
            if len(buffer) > LINE_MAX:
                log("WARN", "board line too long, dropped")
                buffer = b""

    def on_board_line(self, raw: bytes) -> None:
        line = raw.decode("utf-8", errors="replace").strip()
        parts = line.split()
        if len(parts) >= 3 and parts[1] == BRIDGE_ID:
            # Answer to the bridge's own command: kept from the client.
            if parts[0] == "DONE" and parts[2] == self.reply_verb:
                self.reply_line = line
                self.reply_event.set()
            return
        self.send_client(raw + b"\n")

    # ------------------------------------------------------------ client

    def send_client(self, data: bytes) -> None:
        client = self.client
        if client is None:
            return
        try:
            client.sendall(data)
        except OSError:
            # A client that stops reading is treated as gone: its reader thread wakes up.
            try:
                client.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def ask(self, verb: str) -> str | None:
        """Sends a command under the reserved id and waits for its DONE."""
        self.reply_event.clear()
        self.reply_line = None
        self.reply_verb = verb
        if not self.write_serial(f"{BRIDGE_ID} {verb}\n".encode()):
            return None
        if not self.reply_event.wait(STATUS_WAIT_S):
            return None
        return self.reply_line

    def stop_if_moving(self, who: str) -> None:
        status = self.ask("STATUS")
        if status is None:
            log("ERROR", f"{who} left; the board did not answer STATUS, no STOP sent")
            return
        if not any(state in status for state in MOVING_STATES):
            log("OK", f"{who} left; actuator idle")
            return
        # Waiting for STOP's own reply also drops the stopped command's ERR before the
        # next client is let in, so it cannot take it for one of its own.
        if self.ask("STOP") is not None:
            log("WARN", f"{who} left during a move: STOP sent")
        else:
            log("ERROR", f"{who} left during a move and STOP was not confirmed")

    def on_client_line(self, raw: bytes) -> None:
        text = raw.strip()
        if text == b"BRIDGE RESET":
            if not self.reset_board():
                self.send_client(b"ERR - SERIAL_UNAVAILABLE\n")
            return
        # Tokenized as the firmware does: every \r removed, split on spaces and tabs.
        tokens = text.replace(b"\r", b"").split(None, 1)
        if tokens and tokens[0] == BRIDGE_ID.encode():
            self.send_client(f"ERR {BRIDGE_ID} BAD_ARGUMENT reserved id\n".encode())
            return
        if not self.write_serial(raw + b"\n"):
            self.send_client(b"ERR - SERIAL_UNAVAILABLE\n")

    def serve_client(self, conn: socket.socket, who: str) -> None:
        buffer = b""
        overflow = False  # dropping a line too long, up to its newline
        try:
            while True:
                try:
                    chunk = conn.recv(256)
                except socket.timeout:
                    continue
                if not chunk:
                    break
                buffer += chunk
                while b"\n" in buffer:
                    raw, buffer = buffer.split(b"\n", 1)
                    if overflow:
                        overflow = False
                        continue
                    if len(raw) > LINE_MAX:
                        log("WARN", f"{who} sent a line too long, dropped")
                        self.send_client(b"ERR - LINE_TOO_LONG\n")
                        continue
                    self.on_client_line(raw)
                if len(buffer) > LINE_MAX:
                    if not overflow:
                        log("WARN", f"{who} sent a line too long, dropped")
                        self.send_client(b"ERR - LINE_TOO_LONG\n")
                    overflow = True
                    buffer = b""
        except OSError:
            pass
        finally:
            self.client = None
            try:
                conn.close()
            except OSError:
                pass
            try:
                if not self.stopping:
                    self.stop_if_moving(who)
            finally:
                self.slot.release()

    def accept_one(self, conn: socket.socket, addr: tuple[str, int]) -> None:
        who = f"client {addr[0]}:{addr[1]}"
        got_slot = self.slot.acquire(timeout=SLOT_WAIT_S)
        if got_slot and self.stopping:
            # The bridge is stopping: the slot stays with the departure being handled.
            self.slot.release()
            got_slot = False
        if not got_slot:
            log("WARN", f"{who} refused: another client is connected")
            try:
                conn.settimeout(1.0)
                conn.sendall(b"ERR - BRIDGE_BUSY\n")
            except OSError:
                pass
            conn.close()
            return
        try:
            keepalive(conn)
        except OSError as exc:
            log("WARN", f"{who} dropped while connecting: {exc}")
            conn.close()
            self.slot.release()
            return
        self.client = conn
        log("OK", f"{who} connected to the actuator")
        try:
            threading.Thread(target=self.serve_client, args=(conn, who), daemon=True).start()
        except RuntimeError as exc:
            log("ERROR", f"cannot serve {who}: {exc}")
            self.client = None
            conn.close()
            self.slot.release()

    def shutdown(self) -> None:
        """Service stop: a connected client is handled as if it had left.

        With no client, it waits for a departure already being handled to finish its
        STOP, and keeps the slot so that nobody connects in between.
        """
        self.stopping = True
        client = self.client
        if client is None:
            self.slot.acquire(timeout=2 * STATUS_WAIT_S + 0.5)
            return
        self.client = None
        try:
            client.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.stop_if_moving("client (bridge stopping)")

    def serve(self, host: str, port: int) -> None:
        # The TCP port first: a second bridge stops here, before it waits on the serial port.
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            server.bind((host, port))
        except OSError as exc:
            log("ERROR", f"cannot listen on {host}:{port}: {exc} (another bridge running?)")
            sys.exit(1)
        self.open_serial()
        threading.Thread(target=self.serial_reader, daemon=True).start()
        server.listen(4)
        log("OK", f"bridge listening on {host}:{port}")
        while True:
            try:
                conn, addr = server.accept()
                threading.Thread(target=self.accept_one, args=(conn, addr), daemon=True).start()
            except OSError as exc:
                log("WARN", f"connection failed: {exc}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--serial", default=os.environ.get("ATC_SERIAL", DEFAULT_SERIAL))
    parser.add_argument("--host", default=os.environ.get("ATC_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("ATC_PORT", DEFAULT_PORT)))
    parser.add_argument("--dry-run", action="store_true", help="print the configuration, opening nothing")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        print(f"ERROR: invalid TCP port: {args.port}", file=sys.stderr)
        return 2
    if args.dry_run:
        found = os.path.exists(args.serial)
        print(f"{'OK' if found else 'WARN'}: serial port {args.serial} {'present' if found else 'missing'}")
        print(f"OK: would listen on {args.host}:{args.port}")
        return 0
    bridge = Bridge(args.serial)

    def on_term(signum: int, _frame: object) -> None:
        # A second signal must not interrupt the STOP of the first.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        log("OK", f"signal {signum}: stopping the bridge")
        bridge.shutdown()
        sys.exit(0)

    signal.signal(signal.SIGTERM, on_term)
    signal.signal(signal.SIGINT, on_term)
    bridge.serve(args.host, args.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
