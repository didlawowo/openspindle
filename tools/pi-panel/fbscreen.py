"""The 4-inch SPI screen as Linux shows it: a framebuffer and a touch input device.

The Waveshare 4inch RPi LCD (C) has no DRM output: its fbtft driver gives a framebuffer
(`fb_ili9486`, RGB565), and its XPT2046 touch controller an `ADS7846 Touchscreen` input
device. SDL draws off screen; `Framebuffer.show` copies the picture to the screen and
`Touch` turns a finger coming down into one tap at screen coordinates.
"""

from __future__ import annotations

import fcntl
import os
import queue
import struct
import threading
import time
from pathlib import Path

FB_NAME = "fb_ili9486"
TOUCH_NAME = "ADS7846 Touchscreen"

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
SYN_REPORT = 0
BTN_TOUCH = 330
ABS_X, ABS_Y = 0, 1
EVENT = struct.Struct("llHHi")
ABSINFO = struct.Struct("6i")


def log(prefix: str, message: str, **fields: object) -> None:
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    extra = " ".join(f"{k}={v}" for k, v in fields.items())
    print(f"{stamp} {prefix} {message}{' ' + extra if extra else ''}", flush=True)


def find_framebuffer(name: str = FB_NAME) -> Path:
    for entry in sorted(Path("/sys/class/graphics").glob("fb*")):
        if (entry / "name").read_text().strip() == name:
            return entry
    raise FileNotFoundError(f"no framebuffer named {name}")


def find_touch(name: str = TOUCH_NAME) -> str:
    block: dict[str, str] = {}
    for line in Path("/proc/bus/input/devices").read_text().splitlines() + [""]:
        if not line:
            if block.get("N") == f'Name="{name}"':
                handler = next(h for h in block.get("H", "").split("=", 1)[-1].split() if h.startswith("event"))
                return f"/dev/input/{handler}"
            block = {}
            continue
        key, _, value = line.partition(": ")
        block[key] = value
    raise FileNotFoundError(f"no input device named {name}")


class Framebuffer:
    """Copies a pygame surface to an RGB565 framebuffer."""

    def __init__(self, sysfs: Path):
        self.width, self.height = (int(v) for v in (sysfs / "virtual_size").read_text().split(","))
        bpp = int((sysfs / "bits_per_pixel").read_text())
        if bpp != 16:
            raise ValueError(f"{sysfs.name} has {bpp} bits per pixel, not 16")
        self.stride = int((sysfs / "stride").read_text())
        self.device = os.open(f"/dev/{sysfs.name}", os.O_WRONLY)
        self.buffer = None
        log("OK:", "framebuffer opened", device=sysfs.name, size=f"{self.width}x{self.height}")

    def show(self, surface) -> None:
        import pygame

        if self.buffer is None:
            self.buffer = pygame.Surface((self.width, self.height), depth=16, masks=(0xF800, 0x07E0, 0x001F, 0))
        self.buffer.blit(surface, (0, 0))
        pixels = self.buffer.get_buffer().raw
        pitch = self.buffer.get_pitch()
        row = self.width * 2
        if pitch == self.stride:
            os.pwrite(self.device, pixels[: self.stride * self.height], 0)
            return
        data = b"".join(pixels[y * pitch : y * pitch + row].ljust(self.stride, b"\0") for y in range(self.height))
        os.pwrite(self.device, data, 0)

    def close(self) -> None:
        os.close(self.device)


def eviocgabs(axis: int) -> int:
    return (2 << 30) | (ABSINFO.size << 16) | (ord("E") << 8) | (0x40 + axis)


class Touch:
    """Reads the touch device in a thread; each finger coming down is one tap in `taps`."""

    def __init__(
        self,
        path: str,
        width: int,
        height: int,
        swapxy: bool,
        invx: bool,
        invy: bool,
        calibration: tuple[int, int, int, int] | None = None,
    ):
        self.path, self.width, self.height = path, width, height
        self.swapxy, self.invx, self.invy = swapxy, invx, invy
        self.taps: queue.SimpleQueue[tuple[int, int]] = queue.SimpleQueue()
        self.device = os.open(path, os.O_RDONLY)
        self.ranges = {}
        for axis in (ABS_X, ABS_Y):
            info = ABSINFO.unpack(fcntl.ioctl(self.device, eviocgabs(axis), bytes(ABSINFO.size)))
            self.ranges[axis] = (info[1], info[2])
        if calibration is not None:
            # The raw values at the panel's visible edges, narrower than what the device reports.
            self.ranges = {ABS_X: calibration[:2], ABS_Y: calibration[2:]}
        log("OK:", "touch opened", device=path, x=self.ranges[ABS_X], y=self.ranges[ABS_Y])

    def to_screen(self, raw_x: int, raw_y: int) -> tuple[int, int]:
        def fraction(axis: int, value: int) -> float:
            low, high = self.ranges[axis]
            return min(max((value - low) / max(high - low, 1), 0.0), 1.0)

        fx, fy = fraction(ABS_X, raw_x), fraction(ABS_Y, raw_y)
        if self.swapxy:
            fx, fy = fy, fx
        if self.invx:
            fx = 1.0 - fx
        if self.invy:
            fy = 1.0 - fy
        return round(fx * (self.width - 1)), round(fy * (self.height - 1))

    def run(self) -> None:
        position = {ABS_X: 0, ABS_Y: 0}
        down = False
        pending = False
        while True:
            try:
                data = os.read(self.device, EVENT.size * 32)
            except OSError as exc:
                # Without touch the screen's Stop is out of reach: exit, so systemd restarts it.
                log("ERREUR:", "touch read failed, exiting", device=self.path, error=exc)
                os._exit(1)
            for offset in range(0, len(data) - EVENT.size + 1, EVENT.size):
                _, _, etype, code, value = EVENT.unpack_from(data, offset)
                if etype == EV_ABS and code in position:
                    position[code] = value
                elif etype == EV_KEY and code == BTN_TOUCH:
                    pending = bool(value) and not down
                    down = bool(value)
                elif etype == EV_SYN and code == SYN_REPORT and pending:
                    pending = False
                    tap = self.to_screen(position[ABS_X], position[ABS_Y])
                    log("DEBUG:", "tap", raw=(position[ABS_X], position[ABS_Y]), screen=tap)
                    self.taps.put(tap)

    def start(self) -> None:
        threading.Thread(target=self.run_or_exit, daemon=True).start()

    def run_or_exit(self) -> None:
        try:
            self.run()
        except Exception as exc:
            log("ERREUR:", "touch thread failed, exiting", error=repr(exc))
            os._exit(1)
