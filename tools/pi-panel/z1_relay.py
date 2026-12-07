#!/usr/bin/env python3
"""Z1 relay: one link to the machine, one pilot, any number of screens.

The machine link is the Z1's USB device (303A:4002, the default on the Pi) or, for testing on a
computer, a TCP address such as the Z1 simulator's (`--upstream tcp://127.0.0.1:2222`).

- Pilot port (2222 by default): one client, OpenSpindle on the Mac. Its bytes reach the machine
  unchanged, a whole frame at a time; everything the machine sends reaches it unchanged.
- Screen port (2224 by default, 127.0.0.1 only unless --screen-listen says otherwise): any number
  of clients. Each gets a copy of what the machine sends, plus the relay's state in a private
  frame (type 0xF0, JSON). A screen's Stop always reaches the machine, between two of the
  pilot's frames, even during a file transfer; its jog, unlock and reset only while no program
  is sent or played (policy.py). Anything else from a screen is dropped.
- While no pilot is connected, the relay asks the machine for its status itself so screens
  stay current.

The relay never sends a command again by itself and never moves the machine on its own.

On the Pi: z1_relay.py --name <the Z1's own name>   (USB, announced on UDP 3333)
On a computer, against the simulator:
  z1_relay.py --upstream tcp://127.0.0.1:2222 --listen 127.0.0.1 --port 2232 --name ''
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
from urllib.parse import urlparse

import makera
import policy

VID, PID = 0x303A, 0x4002
READ_TIMEOUT_MS = 50
WRITE_TIMEOUT_MS = 2000
POLL_S = 0.5
INFO_S = 1.0
RETRY_S = 2.0
# A pilot that has not asked for status this long is not polling: the relay asks instead.
PILOT_POLL_S = 1.5
# A screen that does not take its bytes this fast is let go, so it never holds up the machine loop.
SCREEN_SEND_TIMEOUT_S = 0.5
PILOT_SEND_TIMEOUT_S = 2.0
# A pilot whose link died without a word (a Mac asleep, another Wi-Fi) is let go after about
# KEEPALIVE_IDLE_S + KEEPALIVE_COUNT × KEEPALIVE_INTERVAL_S seconds.
KEEPALIVE_IDLE_S, KEEPALIVE_INTERVAL_S, KEEPALIVE_COUNT = 10, 5, 3
USER_TIMEOUT_MS = 25000


def log(prefix: str, message: str, **fields: object) -> None:
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    extra = " ".join(f"{k}={v}" for k, v in fields.items())
    print(f"{stamp} {prefix} {message}{' ' + extra if extra else ''}", flush=True)


# ── Machine links ─────────────────────────────────────────────────────────


class UsbLink:
    """The Z1's vendor-class USB device: a bulk IN and a bulk OUT endpoint, not a tty."""

    def __init__(self) -> None:
        import usb.core  # imported here so the TCP mode runs without pyusb
        import usb.util

        self.core, self.util = usb.core, usb.util
        backend = None
        try:
            import libusb_package

            backend = libusb_package.get_libusb1_backend()
        except Exception:
            pass
        dev = usb.core.find(idVendor=VID, idProduct=PID, backend=backend)
        if dev is None:
            raise ConnectionError("Z1 not found on USB (303A:4002)")
        try:
            dev.set_configuration()
        except usb.core.USBError:
            pass  # already configured
        for intf in dev.get_active_configuration():
            bulk = [e for e in intf if usb.util.endpoint_type(e.bmAttributes) == usb.util.ENDPOINT_TYPE_BULK]
            ins = [e for e in bulk if usb.util.endpoint_direction(e.bEndpointAddress) == usb.util.ENDPOINT_IN]
            outs = [e for e in bulk if usb.util.endpoint_direction(e.bEndpointAddress) == usb.util.ENDPOINT_OUT]
            if ins and outs:
                try:
                    if dev.is_kernel_driver_active(intf.bInterfaceNumber):
                        dev.detach_kernel_driver(intf.bInterfaceNumber)
                except (NotImplementedError, usb.core.USBError):
                    pass
                usb.util.claim_interface(dev, intf)
                self.dev, self.intf, self.ep_in, self.ep_out = dev, intf, ins[0], outs[0]
                return
        raise ConnectionError("Z1 without a bulk IN/OUT pair")

    def read(self) -> bytes:
        try:
            size = self.ep_in.wMaxPacketSize or 512
            return bytes(self.dev.read(self.ep_in.bEndpointAddress, size, timeout=READ_TIMEOUT_MS))
        except self.core.USBTimeoutError:
            return b""

    def write(self, data: bytes) -> None:
        size = self.ep_out.wMaxPacketSize or 512
        for offset in range(0, len(data), size):
            self.dev.write(self.ep_out.bEndpointAddress, data[offset : offset + size], timeout=WRITE_TIMEOUT_MS)

    def close(self) -> None:
        try:
            self.util.release_interface(self.dev, self.intf)
        except Exception:
            pass
        self.util.dispose_resources(self.dev)


class TcpLink:
    def __init__(self, host: str, port: int) -> None:
        self.sock = socket.create_connection((host, port), timeout=3)
        self.sock.settimeout(READ_TIMEOUT_MS / 1000)

    def read(self) -> bytes:
        try:
            data = self.sock.recv(65536)
        except socket.timeout:
            return b""
        if not data:
            raise ConnectionError("machine closed the connection")
        return data

    def write(self, data: bytes) -> None:
        self.sock.sendall(data)

    def close(self) -> None:
        self.sock.close()


def open_link(upstream: str):
    if upstream == "usb":
        return UsbLink()
    url = urlparse(upstream)
    if url.scheme != "tcp" or not url.hostname or not url.port:
        raise ValueError(f"upstream must be usb or tcp://host:port, not {upstream!r}")
    return TcpLink(url.hostname, url.port)


# ── Relay ─────────────────────────────────────────────────────────────────


class Relay:
    def __init__(self, upstream: str) -> None:
        self.upstream = upstream
        self.link = None
        self.write_lock = threading.Lock()  # one whole frame at a time reaches the machine
        self.screen_lock = threading.Lock()  # one whole frame at a time reaches the screens
        self.lock = threading.Lock()  # guards the fields below
        self.pilot: socket.socket | None = None
        self.screens: set[socket.socket] = set()
        self.last_transfer: float | None = None
        self.last_pilot_poll = 0.0
        self.program_running = False
        self.machine_state: str | None = None
        self.last_status: float | None = None
        self.inch: bool | None = None
        self.last_pilot_command: float | None = None
        self.stop = threading.Event()

    # State seen by the policy and sent to screens.
    def state(self) -> policy.RelayState:
        with self.lock:
            now = time.monotonic()

            def age(stamp: float | None) -> float | None:
                return None if stamp is None else now - stamp

            return policy.RelayState(
                machine_linked=self.link is not None,
                pilot_connected=self.pilot is not None,
                last_transfer_age_s=age(self.last_transfer),
                program_running=self.program_running,
                machine_state=self.machine_state,
                status_age_s=age(self.last_status),
                inch=self.inch,
                last_pilot_command_age_s=age(self.last_pilot_command),
            )

    def info_frame(self) -> bytes:
        state = self.state()
        return makera.relay_info(
            machine=state.machine_linked,
            pilot=state.pilot_connected,
            busy=policy.program_busy(state),
            manual=policy.manual_allowed(state),
            reason=policy.manual_refusal(state),
        )

    def to_machine(self, raw: bytes) -> bool:
        with self.write_lock:
            link = self.link
            if link is None:
                return False
            try:
                link.write(raw)
                return True
            except Exception as exc:
                log("WARN:", "write to the machine failed", error=exc)
                self.drop_link()
                return False

    def drop_link(self) -> None:
        with self.lock:
            link, self.link, self.program_running = self.link, None, False
            self.machine_state, self.last_status, self.inch = None, None, None
        if link is not None:
            try:
                link.close()
            except Exception:
                pass
            log("WARN:", "machine link lost")
        self.broadcast_info()

    def send_screens(self, data: bytes) -> None:
        with self.lock:
            screens = list(self.screens)
        with self.screen_lock:
            for screen in screens:
                try:
                    screen.sendall(data)  # bounded by SCREEN_SEND_TIMEOUT_S
                except OSError as exc:
                    log("WARN:", "screen too slow or gone, letting it go", error=exc)
                    self.forget_screen(screen)

    def forget_screen(self, screen: socket.socket) -> None:
        with self.lock:
            self.screens.discard(screen)
        try:
            screen.close()
        except OSError:
            pass

    def broadcast_info(self) -> None:
        self.send_screens(self.info_frame())

    # Machine → pilot and screens.
    def machine_loop(self) -> None:
        decoder = makera.Decoder()
        while not self.stop.is_set():
            if self.link is None:
                try:
                    link = open_link(self.upstream)
                except Exception as exc:
                    log("WARN:", "machine not reachable", upstream=self.upstream, error=exc)
                    self.stop.wait(RETRY_S)
                    continue
                with self.lock:
                    self.link = link
                decoder = makera.Decoder()
                log("OK:", "machine linked", upstream=self.upstream)
                self.broadcast_info()
            try:
                data = self.link.read()
            except Exception as exc:
                log("WARN:", "read from the machine failed", error=exc)
                self.drop_link()
                continue
            if not data:
                continue
            with self.lock:
                pilot = self.pilot
            if pilot is not None:
                try:
                    pilot.sendall(data)
                except OSError as exc:
                    # Part of a frame may have gone: the pilot's decoder would lose step, so the
                    # pilot is let go rather than fed what follows.
                    log("WARN:", "send to the pilot failed, letting it go", error=exc)
                    self.drop_pilot(pilot)
            try:
                frames = decoder.push(data)
            except makera.FrameError as exc:
                log("WARN:", "unreadable bytes from the machine", error=exc)
                decoder = makera.Decoder()
                continue
            # Screens get whole frames only, so the relay's own frames never land inside one.
            if frames:
                self.send_screens(b"".join(raw for _, _, raw in frames))
            for ftype, payload, _ in frames:
                if ftype == makera.STATUS:
                    try:
                        status = makera.parse_status(payload)
                    except (ValueError, OverflowError) as exc:
                        log("WARN:", "unreadable status report", error=exc)
                        status = None
                    if status is not None:
                        running = status.progress is not None
                        with self.lock:
                            changed, self.program_running = self.program_running != running, running
                            self.machine_state, self.inch = status.state, status.inch
                            self.last_status = time.monotonic()
                        if changed:
                            self.broadcast_info()

    # The relay asks for status while the pilot does not, and keeps screens' relay state fresh.
    def ticker(self) -> None:
        last_info = 0.0
        while not self.stop.wait(POLL_S):
            state = self.state()
            if state.machine_linked:
                with self.lock:
                    has_screens = bool(self.screens)
                    pilot_polls = self.pilot is not None and time.monotonic() - self.last_pilot_poll < PILOT_POLL_S
                if has_screens and not pilot_polls:
                    self.to_machine(makera.encode(*makera.STATUS_QUERY))
            if time.monotonic() - last_info >= INFO_S:
                last_info = time.monotonic()
                self.broadcast_info()

    # Pilot → machine, a whole frame at a time.
    def serve_pilot(self, client: socket.socket, peer: str) -> None:
        log("OK:", "pilot connected", peer=peer)
        decoder = makera.Decoder()
        try:
            while not self.stop.is_set():
                try:
                    data = client.recv(65536)
                except socket.timeout:
                    continue
                if not data:
                    break
                try:
                    frames = decoder.push(data)
                except makera.FrameError as exc:
                    # Never guess: a pilot that does not frame its bytes is let go.
                    log("ERREUR:", "pilot sent unframed bytes, disconnecting it", peer=peer, error=exc)
                    break
                for ftype, payload, raw in frames:
                    if policy.is_file_frame(ftype):
                        with self.lock:
                            self.last_transfer = time.monotonic()
                    elif policy.is_pilot_query(ftype, payload):
                        with self.lock:
                            self.last_pilot_poll = time.monotonic()
                    else:
                        with self.lock:
                            self.last_pilot_command = time.monotonic()
                    self.to_machine(raw)
        except OSError as exc:
            log("WARN:", "pilot link broken", peer=peer, error=exc)
        finally:
            self.drop_pilot(client)
            log("OK:", "pilot left", peer=peer)
            self.broadcast_info()

    def drop_pilot(self, client: socket.socket) -> None:
        with self.lock:
            if self.pilot is client:
                self.pilot = None
        try:
            client.shutdown(socket.SHUT_RDWR)  # wakes the pilot's loop if another thread drops it
        except OSError:
            pass
        client.close()

    # Screen → machine, through the policy.
    def serve_screen(self, client: socket.socket, peer: str) -> None:
        log("OK:", "screen connected", peer=peer)
        decoder = makera.Decoder()
        try:
            client.sendall(self.info_frame())
            while not self.stop.is_set():
                try:
                    data = client.recv(4096)
                except socket.timeout:
                    continue
                if not data:
                    break
                try:
                    frames = decoder.push(data)
                except makera.FrameError as exc:
                    log("WARN:", "screen sent unframed bytes", peer=peer, error=exc)
                    decoder = makera.Decoder()
                    continue
                for ftype, payload, raw in frames:
                    verdict = policy.screen_frame_verdict(ftype, payload, self.state())
                    if verdict == "forward":
                        sent = self.to_machine(raw)
                        if payload == b"\x18":
                            log("OK:" if sent else "ERREUR:", "screen Stop", peer=peer, sent=sent)
                        elif payload != b"?":
                            log("OK:" if sent else "WARN:", "screen command", peer=peer, command=payload.decode("latin-1").strip(), sent=sent)
                    else:
                        log("WARN:", "screen frame dropped", peer=peer, reason=verdict)
        except OSError as exc:
            log("WARN:", "screen link broken", peer=peer, error=exc)
        finally:
            self.forget_screen(client)
            log("OK:", "screen left", peer=peer)

    def accept_pilots(self, server: socket.socket) -> None:
        while not self.stop.is_set():
            client, addr = server.accept()
            peer = f"{addr[0]}:{addr[1]}"
            with self.lock:
                taken = self.pilot is not None
                if not taken:
                    self.pilot = client
            if taken:
                log("WARN:", "pilot refused: another one is connected", peer=peer)
                client.close()
                continue
            keepalive(client)
            # Bounds both the pilot's reads and the machine loop's sends to it.
            client.settimeout(PILOT_SEND_TIMEOUT_S)
            self.broadcast_info()
            threading.Thread(target=self.serve_pilot, args=(client, peer), daemon=True).start()

    def accept_screens(self, server: socket.socket) -> None:
        while not self.stop.is_set():
            client, addr = server.accept()
            client.settimeout(SCREEN_SEND_TIMEOUT_S)
            with self.lock:
                self.screens.add(client)
            threading.Thread(target=self.serve_screen, args=(client, f"{addr[0]}:{addr[1]}"), daemon=True).start()


def keepalive(client: socket.socket) -> None:
    client.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    for option, value in (("TCP_KEEPIDLE", KEEPALIVE_IDLE_S), ("TCP_KEEPINTVL", KEEPALIVE_INTERVAL_S), ("TCP_KEEPCNT", KEEPALIVE_COUNT)):
        if hasattr(socket, option):
            client.setsockopt(socket.IPPROTO_TCP, getattr(socket, option), value)
    # Keepalive probes wait while sent bytes are unacknowledged; this bounds that case too.
    if hasattr(socket, "TCP_USER_TIMEOUT"):
        client.setsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT, USER_TIMEOUT_MS)


def fatal_on_error(target):
    """A thread that dies takes the process with it, so systemd restarts the relay."""

    def run(*args) -> None:
        try:
            target(*args)
        except Exception as exc:
            log("ERREUR:", "relay thread failed, exiting", thread=target.__name__, error=repr(exc))
            os._exit(1)

    return run


def announce(name: str, port: int, relay: Relay) -> None:
    """Announces the machine on UDP 3333 under its own name, so OpenSpindle knows it."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    while not relay.stop.is_set():
        try:
            probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            probe.connect(("192.0.2.1", 9))  # sends nothing: picks the outgoing interface
            ip = probe.getsockname()[0]
            probe.close()
            # The last field stays 0, as the earlier bridge sent it.
            sock.sendto(f"{name},{ip},{port},0".encode(), ("255.255.255.255", 3333))
        except OSError as exc:
            log("WARN:", "UDP announcement failed", error=exc)
        relay.stop.wait(2)


def listen(host: str, port: int, backlog: int) -> socket.socket:
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((host, port))
    server.listen(backlog)
    return server


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--upstream", default="usb", help="usb (default) or tcp://host:port")
    parser.add_argument("--listen", default="0.0.0.0", help="pilot address")
    parser.add_argument("--port", type=int, default=2222, help="pilot port")
    parser.add_argument("--screen-listen", default="127.0.0.1", help="screen address")
    parser.add_argument("--screen-port", type=int, default=2224)
    parser.add_argument(
        "--name",
        default="",
        help="name announced on UDP 3333, the one the machine announces over Wi-Fi, so OpenSpindle sees one device; empty for none",
    )
    args = parser.parse_args()
    for port in (args.port, args.screen_port):
        if not 1 <= port <= 65535:
            log("ERREUR:", "invalid port", port=port)
            return 2
    try:
        if args.upstream != "usb":
            url = urlparse(args.upstream)
            if url.scheme != "tcp" or not url.hostname or not url.port:
                raise ValueError(f"upstream must be usb or tcp://host:port, not {args.upstream!r}")
        pilots = listen(args.listen, args.port, 1)
        screens = listen(args.screen_listen, args.screen_port, 4)
    except (OSError, ValueError) as exc:
        log("ERREUR:", "cannot start", error=exc)
        return 2
    relay = Relay(args.upstream)
    for target, extra in ((relay.machine_loop, ()), (relay.ticker, ()), (relay.accept_pilots, (pilots,)), (relay.accept_screens, (screens,))):
        threading.Thread(target=fatal_on_error(target), args=extra, daemon=True).start()
    if args.name:
        threading.Thread(target=announce, args=(args.name, args.port, relay), daemon=True).start()
    log("OK:", "relay listening", pilot=f"{args.listen}:{args.port}", screens=f"{args.screen_listen}:{args.screen_port}", upstream=args.upstream, announce=args.name or "none")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        relay.stop.set()
        return 0


if __name__ == "__main__":
    sys.exit(main())
