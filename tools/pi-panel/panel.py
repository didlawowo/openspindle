#!/usr/bin/env python3
"""The Pi's 4-inch screen (480 × 320): follow the Z1, jog it, stop it, reset it.

It is a client of the relay's screen port (z1_relay.py). It shows what the machine says and
nothing made up: the work position in large figures, the machine position small under it, the
state, alarm and tool, and while a program plays its line, percentage and elapsed time. The
time left is not shown: only OpenSpindle on the Mac knows it, and it does not send it.

Stop shows while the relay is linked to a machine and is hidden otherwise. Jog (0.1, 1 or
10 mm at 2, 10 or 25 % speed), unlock and reset are greyed while a program is sent or played,
the Mac has just sent a command or the machine is not at rest; jog also needs Idle and
millimetres. A greyed control says why. Reset asks before it reboots the controller. A press sends one command; nothing is sent again
by itself.

  panel.py --window                  a 480 × 320 window, for a computer
  panel.py                           full screen, on the Pi's SPI framebuffer and touch device
  panel.py --relay 127.0.0.1:2224    the relay's screen address (the default)
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import threading
import time
from dataclasses import dataclass

import fbscreen
import makera

WIDTH, HEIGHT = 480, 320
STEPS_MM = (0.1, 1.0, 10.0)
SPEEDS = (0.02, 0.1, 0.25)
RECONNECT_S = 2.0
# A resistive screen bounces: presses closer together than this after a command are dropped.
COMMAND_GAP_S = 0.4
# The Reset confirmation takes no press this soon after it opens.
CONFIRM_ARM_S = 0.6

BG = (11, 11, 12)
CARD = (28, 29, 32)
LINE = (44, 45, 49)
TEXT = (236, 236, 236)
MUTED = (154, 155, 160)
GREEN = (34, 197, 94)
RED = (220, 38, 38)
AMBER = (245, 158, 11)
SELECTED = (59, 60, 66)


def log(prefix: str, message: str, **fields: object) -> None:
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    extra = " ".join(f"{k}={v}" for k, v in fields.items())
    print(f"{stamp} {prefix} {message}{' ' + extra if extra else ''}", flush=True)


def fmt_number(value: float | None) -> str:
    return "—" if value is None else f"{value:.3f}"


def fmt_elapsed(seconds: float) -> str:
    seconds = int(seconds)
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes:02d}:{secs:02d}"


def jog_command(axis: str, direction: int, step: float, speed: float) -> bytes:
    distance = f"{direction * step:.4f}".rstrip("0").rstrip(".")
    scale = f"{speed:.4f}".rstrip("0").rstrip(".")
    return f"$J {axis}{distance} F{scale}".encode()


@dataclass
class Button:
    key: str
    label: str
    rect: tuple[int, int, int, int]
    enabled: bool = True
    tone: str = "plain"  # plain, selected, stop, confirm


class RelayClient:
    """Keeps a connection to the relay's screen port and decodes what comes in."""

    def __init__(self, address: tuple[str, int], on_frame) -> None:
        self.address = address
        self.on_frame = on_frame
        self.sock: socket.socket | None = None
        self.lock = threading.Lock()
        self.stop = threading.Event()

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                sock = socket.create_connection(self.address, timeout=3)
            except OSError:
                self.on_frame(None)
                self.stop.wait(RECONNECT_S)
                continue
            sock.settimeout(1)
            with self.lock:
                self.sock = sock
            log("OK:", "relay connected", relay=f"{self.address[0]}:{self.address[1]}")
            decoder = makera.Decoder()
            try:
                while not self.stop.is_set():
                    try:
                        data = sock.recv(65536)
                    except socket.timeout:
                        continue
                    if not data:
                        break
                    for frame in decoder.push(data):
                        self.on_frame(frame)
            except (OSError, makera.FrameError) as exc:
                log("WARN:", "relay link broken", error=exc)
            with self.lock:
                self.sock = None
            sock.close()
            self.on_frame(None)
            log("WARN:", "relay disconnected")
            self.stop.wait(RECONNECT_S)

    def send(self, ftype: int, payload: bytes) -> bool:
        with self.lock:
            sock = self.sock
        if sock is None:
            return False
        try:
            sock.sendall(makera.encode(ftype, payload))
            return True
        except OSError as exc:
            log("WARN:", "send to the relay failed", error=exc)
            return False


class Panel:
    """Screen state and drawing. No sockets: `send` is given, frames are pushed in."""

    def __init__(self, send, probe_tool: int | None = None) -> None:
        import pygame

        self.pg = pygame
        self.send = send
        self.probe_tool = probe_tool  # the machine's tool number for its 3D probe
        self.lock = threading.Lock()
        self.relay_up = False
        self.info: dict = {}
        self.status: makera.Status | None = None
        self.tab = "follow"
        self.step = STEPS_MM[1]
        self.speed = SPEEDS[1]
        self.confirm_reset = False
        self.confirm_opened = 0.0
        self.last_command = 0.0
        self.dirty = True
        self.buttons: list[Button] = []
        mono = "dejavusansmono,menlo,couriernew,monospace"
        self.font = pygame.font.Font(None, 22)
        self.font_small = pygame.font.Font(None, 18)
        self.font_bold = pygame.font.Font(None, 26)
        self.mono_big = pygame.font.SysFont(mono, 26, bold=True)
        self.mono_mid = pygame.font.SysFont(mono, 20, bold=True)
        self.mono = pygame.font.SysFont(mono, 13)

    # ── State ───────────────────────────────────────────────────────────

    def push(self, frame: tuple[int, bytes, bytes] | None) -> None:
        with self.lock:
            if frame is None:
                if self.relay_up or self.info:
                    self.relay_up, self.info, self.status, self.confirm_reset = False, {}, None, False
                    self.dirty = True
                return
            self.relay_up = True
            ftype, payload, _ = frame
            if ftype == makera.RELAY_INFO:
                try:
                    info = json.loads(payload)
                except ValueError:
                    return
                if info != self.info:
                    self.info, self.dirty = info, True
                    if not info.get("machine"):
                        self.status, self.confirm_reset = None, False
            elif ftype == makera.STATUS:
                status = makera.parse_status(payload)
                if status is not None and status != self.status:
                    self.status, self.dirty = status, True

    @property
    def machine(self) -> bool:
        return self.relay_up and bool(self.info.get("machine"))

    def blocked_reason(self) -> str | None:
        """Why jog, unlock and reset are greyed, or None when they are allowed."""
        if not self.machine:
            return "No machine"
        if not self.info.get("manual"):
            return self.info.get("reason") or "Not allowed now"
        if self.status is None:
            return "Waiting for the machine's status"
        return None

    # ── Input ───────────────────────────────────────────────────────────

    def tap(self, pos: tuple[int, int]) -> None:
        with self.lock:
            button = next((b for b in reversed(self.buttons) if b.enabled and _inside(b.rect, pos)), None)
        if button is not None:
            self.press(button.key)

    def press(self, key: str) -> None:
        now = time.monotonic()
        if key.startswith("reset-") and now - self.confirm_opened < CONFIRM_ARM_S:
            return
        if (key.startswith("jog:") or key in ("unlock", "reset", "reset-confirm")) and now - self.last_command < COMMAND_GAP_S:
            log("WARN:", "press dropped: too soon after the last command", key=key)
            return
        if key.startswith("jog:") or key in ("unlock", "reset-confirm"):
            self.last_command = now
        if key == "stop":
            sent = self.send(*makera.HALT)
            log("OK:" if sent else "ERREUR:", "Stop pressed", sent=sent)
        elif key in ("follow", "controls"):
            self.tab = key
        elif key.startswith("step:"):
            self.step = float(key[5:])
        elif key.startswith("speed:"):
            self.speed = float(key[6:])
        elif key.startswith("jog:"):
            _, axis, sign = key.split(":")
            command = jog_command(axis, 1 if sign == "+" else -1, self.step, self.speed)
            sent = self.send(makera.COMMAND, command)
            log("OK:" if sent else "WARN:", "jog pressed", command=command.decode(), sent=sent)
        elif key == "unlock":
            sent = self.send(makera.COMMAND, b"$X")
            log("OK:" if sent else "WARN:", "unlock pressed", sent=sent)
        elif key == "reset":
            self.confirm_reset = True
            self.confirm_opened = now
        elif key == "reset-cancel":
            self.confirm_reset = False
        elif key == "reset-confirm":
            self.confirm_reset = False
            sent = self.send(makera.COMMAND, b"reset")
            log("OK:" if sent else "WARN:", "reset confirmed", sent=sent)
        self.dirty = True

    # ── Drawing ─────────────────────────────────────────────────────────

    def draw(self, surface) -> None:
        with self.lock:
            self.dirty = False
            self.buttons = []
            surface.fill(BG)
            self.draw_bar(surface)
            if not self.relay_up:
                self.draw_message(surface, "Relay not reachable", "The screen reconnects by itself.")
            elif not self.machine:
                self.draw_message(surface, "No machine", "The relay is not linked to the Z1.")
            elif self.tab == "follow":
                self.draw_follow(surface)
            else:
                self.draw_controls(surface)
            if self.machine:
                self.add(surface, Button("stop", "Stop", (340, 270, 132, 44), tone="stop"))
            if self.confirm_reset and self.machine:
                self.draw_confirm(surface)

    def draw_bar(self, surface) -> None:
        pg = self.pg
        status = self.status
        if not self.machine:
            title = "Z1 · disconnected"
        elif status is None:
            title = "Z1 · …"
        else:
            title = f"Z1 · {status.state}"
        dot = GREEN if self.machine else MUTED
        pg.draw.circle(surface, dot, (14, 16), 5)
        self.text(surface, title, (26, 7), self.font, TEXT)
        if self.machine and self.info.get("pilot"):
            self.text(surface, "Mac", (150, 9), self.font_small, MUTED)
        if self.machine:
            self.add(surface, Button("follow", "Follow", (296, 4, 86, 26), tone="selected" if self.tab == "follow" else "plain"))
            self.add(surface, Button("controls", "Controls", (386, 4, 90, 26), tone="selected" if self.tab == "controls" else "plain"))
        pg.draw.line(surface, LINE, (0, 33), (WIDTH, 33))

    def draw_message(self, surface, title: str, detail: str) -> None:
        self.text(surface, title, (16, 120), self.font_bold, TEXT)
        self.text(surface, detail, (16, 150), self.font, MUTED)

    def tool_name(self, number: int, prefix: str) -> str:
        """A tool as the screen names it: the 3D probe by name, any other by its number."""
        if number == self.probe_tool:
            return f"3D probe (T{number})"
        return f"{prefix}T{number}"

    def draw_follow(self, surface) -> None:
        pg = self.pg
        status = self.status
        work = status.work if status else None
        names = ["X", "Y", "Z", "A"][: max(3, len(work) if work else 3)]
        width = (WIDTH - 16 - 6 * (len(names) - 1)) // len(names)
        values = [work[i] if work and i < len(work) else None for i in range(len(names))]
        # One size for every card: the figures shrink together when one would be cut.
        fits = all(self.mono_big.size(fmt_number(v))[0] <= width - 12 for v in values)
        font = self.mono_big if fits else self.mono_mid
        for index, name in enumerate(names):
            x = 8 + index * (width + 6)
            pg.draw.rect(surface, CARD, (x, 40, width, 64), border_radius=10)
            self.text(surface, name, (x + 8, 45), self.font_small, MUTED)
            self.text(surface, fmt_number(values[index]), (x + 6, 66), font, TEXT)
        machine = status.machine if status else None
        if machine:
            parts = "   ".join(f"{n} {fmt_number(v)}" for n, v in zip("XYZA", machine))
            self.text(surface, "Machine", (10, 112), self.font_small, MUTED)
            self.text(surface, parts, (70, 112), self.mono, MUTED)
        y = 138
        if status and status.alarm is not None:
            self.text(surface, f"Alarm {status.alarm}: unlock or reset on Controls", (10, y), self.font, AMBER)
            y += 26
        if status and status.tool is not None:
            tool = self.tool_name(status.tool, "Tool ")
            # The machine asks for the next tool only during a tool change.
            if status.state == "Tool" and status.requested_tool is not None:
                tool += f" · next {self.tool_name(status.requested_tool, '')}"
            self.text(surface, tool, (10, y), self.font, TEXT)
            y += 26
        progress = status.progress if status else None
        if progress:
            line, percent, elapsed = progress
            pg.draw.rect(surface, LINE, (10, y + 4, WIDTH - 20, 10), border_radius=5)
            pg.draw.rect(surface, GREEN, (10, y + 4, int((WIDTH - 20) * min(percent, 100) / 100), 10), border_radius=5)
            self.text(surface, f"Line {line}   {percent:.0f} %   elapsed {fmt_elapsed(elapsed)}", (10, y + 20), self.mono, TEXT)
        elif self.info.get("busy"):
            self.text(surface, "The Mac is sending a program", (10, y), self.font, MUTED)
        else:
            self.text(surface, "No program running", (10, y), self.font, MUTED)

    def draw_controls(self, surface) -> None:
        reason = self.blocked_reason()
        state = self.status.state if self.status else None
        # Jog distances follow the controller's unit mode; the screen works in millimetres.
        millimetres = self.status is not None and self.status.inch is False
        can_jog = reason is None and state == "Idle" and millimetres
        size, gap, x0, y0 = 50, 4, 8, 42
        pad = {
            (1, 0): ("jog:Y:-", "Y−"),
            (0, 1): ("jog:X:-", "X−"),
            (2, 1): ("jog:X:+", "X+"),
            (1, 2): ("jog:Y:+", "Y+"),
        }
        for (col, row), (key, label) in pad.items():
            rect = (x0 + col * (size + gap), y0 + row * (size + gap), size, size)
            self.add(surface, Button(key, label, rect, enabled=can_jog))
        zx = x0 + 3 * (size + gap) + 8
        self.add(surface, Button("jog:Z:+", "Z+", (zx, y0, size, size), enabled=can_jog))
        self.add(surface, Button("jog:Z:-", "Z−", (zx, y0 + 2 * (size + gap), size, size), enabled=can_jog))
        rx = zx + size + 16
        self.text(surface, "Step (mm)", (rx, 40), self.font_small, MUTED)
        for index, step in enumerate(STEPS_MM):
            label = f"{step:g}"
            tone = "selected" if step == self.step else "plain"
            self.add(surface, Button(f"step:{step}", label, (rx + index * 66, 56, 62, 40), tone=tone))
        self.text(surface, "Speed", (rx, 102), self.font_small, MUTED)
        for index, speed in enumerate(SPEEDS):
            tone = "selected" if speed == self.speed else "plain"
            self.add(surface, Button(f"speed:{speed}", f"{speed * 100:g} %", (rx + index * 66, 118, 62, 40), tone=tone))
        self.add(surface, Button("unlock", "Unlock", (rx, 166, 95, 40), enabled=reason is None and state == "Alarm"))
        self.add(surface, Button("reset", "Reset", (rx + 103, 166, 95, 40), enabled=reason is None))
        if reason is not None:
            self.text(surface, reason, (10, 214), self.font, AMBER)
        elif state == "Alarm":
            self.text(surface, "Alarm: unlock or reset before jogging", (10, 214), self.font, AMBER)
        elif state != "Idle":
            self.text(surface, f"Jog waits for Idle (now {state})", (10, 214), self.font, AMBER)
        elif not millimetres:
            self.text(surface, "Jog needs millimetres: the unit mode is inches or unknown", (10, 214), self.font, AMBER)

    def draw_confirm(self, surface) -> None:
        pg = self.pg
        shade = pg.Surface((WIDTH, HEIGHT), pg.SRCALPHA)
        shade.fill((0, 0, 0, 190))
        surface.blit(shade, (0, 0))
        self.buttons = [b for b in self.buttons if b.key == "stop"]
        pg.draw.rect(surface, CARD, (40, 70, 400, 150), border_radius=12)
        self.text(surface, "Reset the controller?", (60, 86), self.font_bold, TEXT)
        self.text(surface, "The machine reboots and forgets its position.", (60, 116), self.font, MUTED)
        # Reset confirms on the left, away from the Controls tab's Reset button, so a double
        # press on that button cannot land on it.
        self.add(surface, Button("reset-confirm", "Reset", (60, 160, 170, 44), tone="stop"))
        self.add(surface, Button("reset-cancel", "Cancel", (250, 160, 170, 44)))
        stop = next((b for b in self.buttons if b.key == "stop"), None)
        if stop is not None:
            self.add(surface, stop)  # Stop stays on top and pressable

    def add(self, surface, button: Button) -> None:
        pg = self.pg
        fill = {"plain": (38, 39, 43), "selected": SELECTED, "stop": RED, "confirm": GREEN}[button.tone]
        border = RED if button.tone == "stop" else (58, 59, 64)
        rect = pg.Rect(button.rect)
        if not button.enabled:
            fill, border = (24, 25, 28), (40, 41, 45)
        pg.draw.rect(surface, fill, rect, border_radius=10)
        pg.draw.rect(surface, border, rect, width=1, border_radius=10)
        color = TEXT if button.enabled else (80, 81, 86)
        label = self.font_bold.render(button.label, True, color)
        surface.blit(label, label.get_rect(center=rect.center))
        self.buttons.append(button)

    def text(self, surface, text: str, pos: tuple[int, int], font, color) -> None:
        surface.blit(font.render(text, True, color), pos)


def _inside(rect: tuple[int, int, int, int], pos: tuple[int, int]) -> bool:
    x, y, w, h = rect
    return x <= pos[0] < x + w and y <= pos[1] < y + h


def parse_address(text: str) -> tuple[str, int]:
    host, sep, port = text.rpartition(":")
    if not sep or not host or not port.isdigit() or not 1 <= int(port) <= 65535:
        raise ValueError(f"relay address must be host:port, not {text!r}")
    return host, int(port)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--relay", default="127.0.0.1:2224", help="the relay's screen address")
    parser.add_argument("--window", action="store_true", help="a 480 × 320 window instead of the Pi's screen")
    parser.add_argument("--probe-tool", type=int, help="the machine's tool number for its 3D probe, shown by name")
    parser.add_argument("--touch-swapxy", action="store_true", help="swap the touch axes")
    parser.add_argument("--touch-invx", action="store_true", help="reverse the touch X axis")
    parser.add_argument("--touch-invy", action="store_true", help="reverse the touch Y axis")
    parser.add_argument(
        "--touch-calibration",
        metavar="XMIN,XMAX,YMIN,YMAX",
        help="raw touch values at the visible edges (before swapxy); the device's full range by default",
    )
    args = parser.parse_args()
    try:
        address = parse_address(args.relay)
    except ValueError as exc:
        log("ERREUR:", str(exc))
        return 2
    calibration = None
    if args.touch_calibration:
        try:
            calibration = tuple(int(v) for v in args.touch_calibration.split(","))
        except ValueError:
            calibration = ()
        if len(calibration) != 4:
            log("ERREUR:", "--touch-calibration takes four integers", value=args.touch_calibration)
            return 2
    framebuffer = None
    touch = None
    if not args.window:
        # The SPI screen has no DRM output: SDL draws off screen and the picture is copied to its
        # framebuffer; touches are read from its input device.
        os.environ["SDL_VIDEODRIVER"] = "dummy"
        try:
            framebuffer = fbscreen.Framebuffer(fbscreen.find_framebuffer())
            touch = fbscreen.Touch(fbscreen.find_touch(), WIDTH, HEIGHT, args.touch_swapxy, args.touch_invx, args.touch_invy, calibration)
        except (OSError, ValueError, StopIteration) as exc:
            log("ERREUR:", "the Pi's screen is not usable", error=exc)
            return 1
        touch.start()
    import pygame

    pygame.init()
    screen = pygame.display.set_mode((WIDTH, HEIGHT))
    pygame.display.set_caption("OpenSpindle Pi panel")
    client: RelayClient
    panel = Panel(lambda ftype, payload: client.send(ftype, payload), args.probe_tool)
    client = RelayClient(address, panel.push)
    threading.Thread(target=client.run, daemon=True).start()
    clock = pygame.time.Clock()
    log("OK:", "panel started", relay=args.relay, window=args.window, probe_tool=args.probe_tool)
    try:
        while True:
            for event in pygame.event.get():
                if event.type == pygame.QUIT:
                    return 0
                # SDL turns a touch into a mouse press too: handling both would send a jog twice.
                if event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
                    panel.tap(event.pos)
            while touch is not None and not touch.taps.empty():
                panel.tap(touch.taps.get())
            if panel.dirty:
                panel.draw(screen)
                if framebuffer is not None:
                    framebuffer.show(screen)
                else:
                    pygame.display.flip()
            clock.tick(30)
    except KeyboardInterrupt:
        return 0
    finally:
        client.stop.set()
        pygame.quit()


if __name__ == "__main__":
    sys.exit(main())
