"""Makera framing and status reports, as the relay and the screen need them.

Frames are 0x8668 | length u16 | type u8 | payload | CRC-16/XMODEM u16 | 0x55AA, where length
counts type + payload + CRC (src/machine/firmware/makera/codec.ts). The status report is
Kernel.cpp's get_query_string (src/machine/firmware/makera/status.ts); only what the screen
shows is read here.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field

CONTROL = 0xA1
COMMAND = 0xA2
FILE_FIRST = 0xB0
FILE_LAST = 0xB6
STATUS = 0x81
NORMAL_INFO = 0x90
# Private to the relay: it sends the screen its state (machine link, pilot) in this frame.
RELAY_INFO = 0xF0

FILE_DATA = 0xB3
MAX_PAYLOAD = 512
MAX_DATA_PAYLOAD = 8192 + 4
MAX_BUFFER = 131072

STATUS_QUERY = (CONTROL, b"?")
HALT = (CONTROL, b"\x18")


def crc16(data: bytes) -> int:
    crc = 0
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ (0x1021 if crc & 0x8000 else 0)) & 0xFFFF
    return crc


def encode(ftype: int, payload: bytes = b"") -> bytes:
    body = (len(payload) + 3).to_bytes(2, "big") + bytes([ftype]) + payload
    return b"\x86\x68" + body + crc16(body).to_bytes(2, "big") + b"\x55\xaa"


def payload_limit(ftype: int) -> int:
    return MAX_DATA_PAYLOAD if ftype == FILE_DATA else MAX_PAYLOAD


class FrameError(Exception):
    pass


class Decoder:
    """Stream decoder. `push` returns whole frames as (type, payload, raw bytes)."""

    def __init__(self) -> None:
        self.buffer = b""

    def push(self, chunk: bytes) -> list[tuple[int, bytes, bytes]]:
        self.buffer += chunk
        if len(self.buffer) > MAX_BUFFER:
            self.buffer = b""
            raise FrameError("frame buffer exceeded its limit")
        frames = []
        while True:
            start = self.buffer.find(b"\x86\x68")
            if start < 0:
                self.buffer = self.buffer[-1:] if self.buffer.endswith(b"\x86") else b""
                return frames
            self.buffer = self.buffer[start:]
            if len(self.buffer) < 5:
                return frames
            length = int.from_bytes(self.buffer[2:4], "big")
            ftype = self.buffer[4]
            if length < 3 or length - 3 > payload_limit(ftype):
                self.buffer = self.buffer[2:]
                raise FrameError("invalid frame length")
            total = length + 6
            if len(self.buffer) < total:
                return frames
            raw, self.buffer = self.buffer[:total], self.buffer[total:]
            if raw[-2:] != b"\x55\xaa" or int.from_bytes(raw[-4:-2], "big") != crc16(raw[2 : length + 2]):
                raise FrameError("invalid frame footer or CRC")
            frames.append((ftype, raw[5:-4], raw))


def relay_info(**state: object) -> bytes:
    return encode(RELAY_INFO, json.dumps(state, separators=(",", ":")).encode())


@dataclass
class Status:
    state: str
    work: tuple[float, ...] | None = None
    machine: tuple[float, ...] | None = None
    alarm: int | None = None
    # (line, percent, elapsed seconds) while the machine plays a file.
    progress: tuple[int, float, float] | None = None
    tool: int | None = None
    requested_tool: int | None = None
    inch: bool | None = None  # None while the C field is missing or incomplete
    fields: dict[str, list[str]] = field(default_factory=dict)


STATES = {"Idle", "Run", "Hold", "Home", "Alarm", "Sleep", "Pause", "Wait", "Tool"}


def _number(text: str | None) -> float | None:
    try:
        value = float(text) if text is not None and text.strip() else None
    except ValueError:
        return None
    # nan and inf are not readings: int() of them would raise further on.
    return value if value is None or math.isfinite(value) else None


def _position(values: list[str] | None, scale: float) -> tuple[float, ...] | None:
    if not values or not 3 <= len(values) <= 5:
        return None
    numbers = [_number(v) for v in values]
    if any(n is None for n in numbers[:3]):
        return None
    axes = [n * scale for n in numbers[:3]]  # type: ignore[operator]
    if len(numbers) > 3 and numbers[3] is not None:
        axes.append(numbers[3] * scale)  # type: ignore[operator]
    return tuple(axes)


def parse_status(payload: bytes) -> Status | None:
    """A status report `<State|MPos:..|WPos:..|...>`, or None for anything else."""
    text = payload.decode("latin-1").strip()
    if len(text) > 512 or not text.startswith("<") or not text.endswith(">"):
        return None
    parts = text[1:-1].split("|")
    if parts[0] not in STATES:
        return None
    values: dict[str, list[str]] = {}
    for part in parts[1:]:
        key, sep, rest = part.partition(":")
        if sep:
            values[key] = rest.split(",")
    c = values.get("C", [])
    # The unit mode is known only from a whole C field, as OpenSpindle reads it (status.ts).
    inch = c[2] == "1" if len(c) == 4 and c[2] in ("0", "1") else None
    scale = 25.4 if inch else 1.0
    progress = None
    p = [_number(v) for v in values.get("P", [])]
    if len(p) == 3 and all(v is not None and v >= 0 for v in p):
        progress = (int(p[0]), float(p[1]), float(p[2]))  # type: ignore[arg-type]
    h = _number(values.get("H", [None])[0])
    tool_values = values.get("T", [])
    tool = _number(tool_values[0]) if tool_values else None
    requested = _number(tool_values[2]) if len(tool_values) == 3 else None
    return Status(
        state=parts[0],
        work=_position(values.get("WPos"), scale),
        machine=_position(values.get("MPos"), scale),
        alarm=int(h) if h is not None else None,
        progress=progress,
        tool=int(tool) if tool is not None else None,
        requested_tool=int(requested) if requested is not None else None,
        inch=inch,
        fields=values,
    )
