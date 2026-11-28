# /// script
# requires-python = ">=3.11"
# dependencies = ["pyserial==3.5"]
# ///
"""Bench tool for the ATC actuator: console, single command, board check.

It speaks the protocol of docs/atc-actuator.md as OpenSpindle will: it opens a
local port exclusively without driving the reset lines (macOS's CP2102 driver
still reboots the board), or connects to the Raspberry Pi bridge
(socket://<host>:2230). It accepts a board that reboots (HELLO line) or one
already running (PING reply), ignores lines outside the protocol and matches each
reply to its command by id.
"""

from __future__ import annotations

import argparse
import itertools
import sys
import threading
import time

import serial

PROTOCOL_PREFIXES = ("HELLO ", "ACK ", "DONE ", "ERR ", "EVT ", "PARAM ", "# ")
DEFAULT_PORT = "/dev/cu.usbserial-0001"
HELLO_WAIT_S = 1.5


class BoardReset(RuntimeError):
    """The board rebooted during a command: it is cancelled and the position is lost."""

    def __init__(self, command: str, hello: str) -> None:
        super().__init__(f"reboot during '{command}': {hello}")
        self.hello = hello


class BridgeBusy(RuntimeError):
    """The Raspberry Pi bridge already serves another client."""


class Link:
    """Link to the actuator, one command at a time."""

    def __init__(self, port: str, verbose: bool = False, reset: bool = False) -> None:
        self.verbose = verbose
        self.ids = itertools.count(1)
        # A local port (/dev/...) or the Raspberry Pi bridge (socket://host:2230).
        self.remote = port.startswith("socket://")
        self.ser = serial.serial_for_url(port, do_not_open=True)
        self.ser.timeout = 0.1
        if not self.remote:
            self.ser.baudrate = 115200
            self.ser.exclusive = True
            # DTR and RTS idle. On macOS the CP2102 driver still toggles them on open
            # and the board reboots: hence HELLO or PING afterwards.
            self.ser.dtr = False
            self.ser.rts = False
        self.ser.open()
        if reset:
            self._reset()
        self.hello = self._wait_hello()

    def _reset(self) -> None:
        """Reboots the board through its EN pin (RTS), like its button."""
        if self.remote:
            self.ser.write(b"BRIDGE RESET\n")
            return
        self.ser.rts = True
        time.sleep(0.1)
        self.ser.rts = False

    def _readline(self) -> str | None:
        raw = self.ser.readline()
        if not raw:
            return None
        line = raw.decode("utf-8", errors="replace").strip()
        if not line.startswith(PROTOCOL_PREFIXES):
            # Boot loader bytes or noise: outside the protocol.
            if self.verbose and line:
                print(f"  (ignored) {line}")
            return None
        if self.verbose:
            print(f"  <- {line}")
        if line == "ERR - BRIDGE_BUSY":
            raise BridgeBusy("the bridge already serves another client")
        return line

    def _wait_hello(self) -> str:
        """Returns the HELLO line if the board rebooted, otherwise the PING reply."""
        deadline = time.monotonic() + HELLO_WAIT_S
        while time.monotonic() < deadline:
            line = self._readline()
            if line and line.startswith("HELLO "):
                return line
        try:
            final, _ = self.send("PING", timeout=2.0)
        except BoardReset as reset:
            # HELLO after the wait: the board has just rebooted, as expected.
            return reset.hello
        return final

    def send(self, command: str, timeout: float = 30.0) -> tuple[str, list[str]]:
        """Sends a command and returns (final reply, lines received before it)."""
        cid = str(next(self.ids))
        if self.verbose:
            print(f"  -> {cid} {command}")
        self.ser.write(f"{cid} {command}\n".encode())
        extra: list[str] = []
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            line = self._readline()
            if line is None:
                continue
            parts = line.split()
            if parts[0] == "HELLO":
                raise BoardReset(command, line)
            if parts[0] in ("DONE", "ERR") and len(parts) > 1 and parts[1] == cid:
                return line, extra
            extra.append(line)
        raise TimeoutError(f"no reply to '{command}'")

    def send_raw(self, line: str, timeout: float = 5.0) -> str:
        """Sends a line without adding an id; returns the first final reply."""
        self.ser.write(f"{line}\n".encode())
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            got = self._readline()
            if got and got.startswith("HELLO "):
                raise BoardReset(line, got)
            if got and got.split()[0] in ("DONE", "ERR"):
                return got
        raise TimeoutError(f"no reply to '{line}'")

    def close(self) -> None:
        self.ser.close()


def console(port: str) -> int:
    link = Link(port, verbose=False)
    print(link.hello)
    stop = threading.Event()

    def reader() -> None:
        while not stop.is_set():
            raw = link.ser.readline()
            if raw:
                print(raw.decode("utf-8", errors="replace").rstrip())

    threading.Thread(target=reader, daemon=True).start()
    print("Commands: PING STATUS HOME OPEN CLOSE STOP CLEAR GET SET SAVE DEFAULTS; Ctrl-D to quit")
    try:
        for line in sys.stdin:
            link.ser.write((line.strip() + "\n").encode())
    finally:
        stop.set()
        link.close()
    return 0


def send(port: str, command: list[str]) -> int:
    link = Link(port)
    final, extra = link.send(" ".join(command))
    for line in extra:
        print(line)
    print(final)
    link.close()
    return 0 if final.startswith("DONE") else 1


def check(port: str, unplugged: bool) -> int:
    """Board check with the motor unplugged. No setting is saved."""
    if not unplugged:
        print("ERROR: this check sends real moves (a few hundred steps).")
        print("ERROR: unplug the motor from the TB6600, then run again with --motor-unplugged.")
        return 2
    results: list[tuple[bool, str, str]] = []

    def expect(name: str, final: str, wanted: str) -> None:
        results.append((wanted in final, name, final))

    # First access: deliberate reboot, to check the state at boot.
    link = Link(port, reset=True)
    expect("greeting after reboot", link.hello, "HELLO atc-z1")
    expect("boots unhomed", link.hello, "state=UNHOMED")
    link.send("DEFAULTS")
    # DEFAULTS keeps the wiring: force it to "nothing plugged, NO switches".
    for key in ("dir_invert", "ena_on_level", "home_active_level", "open_sensor_enabled", "open_sensor_active_level"):
        link.send(f"SET {key} 0")
    expect("answers PING", link.send("PING")[0], "DONE")
    status = link.send("STATUS")[0]
    expect("motor disabled at boot", status, "motor=off")
    expect("home switch free (nothing plugged)", status, "home=0")
    expect("OPEN refused before homing", link.send("OPEN")[0], "NOT_HOMED")
    expect("out-of-range setting refused", link.send("SET open_steps 0")[0], "OUT_OF_RANGE")
    expect("unknown setting refused", link.send("SET nope 1")[0], "UNKNOWN_PARAM")
    expect("id too long refused", link.send_raw("1234567890 PING"), "BAD_ARGUMENT")
    expect("STOP with an invalid id still runs", link.send_raw("1234567890 STOP"), "DONE - STOP")
    expect("DEFAULTS keeps the wiring", link.send("DEFAULTS")[0], "wiring kept")

    # Homing travels longer than the opening: refused before any move.
    link.send("SET home_max_steps 5000")
    expect("homing travel too long refused", link.send("HOME")[0], "BAD_CONFIG")
    link.send("SET home_max_steps 1200")
    link.send("SET home_backoff_max 500")
    expect("backoff longer than the clearing travel refused", link.send("HOME")[0], "BAD_CONFIG")
    link.send("SET home_backoff_max 100")

    # Switch missing: home is never found and the board faults.
    final, extra = link.send("HOME", timeout=20)
    expect("HOME acknowledged before it ends", " ".join(extra), "ACK")
    expect("switch missing: HOME_NOT_FOUND", final, "HOME_NOT_FOUND pos=-1200")
    expect("motor disabled after the fault", link.send("STATUS")[0], "motor=off")
    expect("HOME refused while faulted", link.send("HOME")[0], "FAULTED")
    expect("STOP keeps the fault", link.send("STOP")[0], "state=FAULT")
    expect("CLEAR clears the fault", link.send("CLEAR")[0], "state=UNHOMED")

    # Reversed polarity with nothing plugged: the switch looks stuck.
    link.send("SET home_active_level 1")
    expect("stuck switch: SWITCH_STUCK", link.send("HOME", timeout=20)[0], "SWITCH_STUCK pos=")
    link.send("CLEAR")
    link.send("SET home_active_level 0")

    # "Collet open" switch enabled and read pressed: HOME refused before any step.
    link.send("SET open_sensor_enabled 1")
    link.send("SET open_sensor_active_level 1")
    expect("collet read open: HOME refused", link.send("HOME")[0], "OPEN_SENSOR_ACTIVE")
    link.send("SET open_sensor_enabled 0")
    link.send("SET open_sensor_active_level 0")

    # STOP during a move: the current command gets ERR STOPPED.
    cid = next(link.ids)
    link.ser.write(f"{cid} HOME\n".encode())
    time.sleep(0.5)
    final, extra = link.send("STOP")
    expect("STOP during HOME", final, "was=moving state=UNHOMED")
    expect("running HOME ended by STOPPED", " ".join(extra), f"ERR {cid} STOPPED")
    link.send("SET home_max_steps 300")
    link.close()

    # Reopening: the board answers, rebooted (HELLO) or not (PING).
    link = Link(port)
    expect("reopened: board reachable", link.hello, "atc-z1")
    link.close()

    # Reboot: unsaved settings are forgotten.
    link = Link(port, reset=True)
    expect("unsaved settings forgotten on reboot", link.send("GET home_max_steps")[0], "home_max_steps=1200")
    link.close()

    for ok, name, line in results:
        print(f"{'OK:   ' if ok else 'ERROR:'} {name}  [{line}]")
    failed = sum(1 for ok, _, _ in results if not ok)
    print(f"{len(results) - failed}/{len(results)} checks passed")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", default=DEFAULT_PORT, help="local port, or the Raspberry Pi bridge: socket://<host>:2230")
    sub = parser.add_subparsers(dest="mode", required=True)
    sub.add_parser("console", help="interactive console")
    p_send = sub.add_parser("send", help="send one command")
    p_send.add_argument("command", nargs="+")
    p_check = sub.add_parser("check", help="board check, motor unplugged")
    p_check.add_argument("--motor-unplugged", action="store_true", help="confirms the motor is unplugged")
    args = parser.parse_args()
    try:
        if args.mode == "console":
            return console(args.port)
        if args.mode == "send":
            return send(args.port, args.command)
        return check(args.port, args.motor_unplugged)
    except BridgeBusy as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
