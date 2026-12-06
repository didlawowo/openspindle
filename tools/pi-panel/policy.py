"""Who may do what through the relay. Pure: no sockets, no clocks, no USB.

The Mac (the pilot) drives the machine. A screen reads what the machine says and may always
stop it. It may jog, unlock and reset only while nobody is sending or playing a program: no
file transfer from the pilot for TRANSFER_QUIET_S seconds and no program progress (P:) in the
last status report.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from makera import COMMAND, CONTROL, FILE_FIRST, FILE_LAST

TRANSFER_QUIET_S = 5.0

# The Makera adapter's jog limits (src/machine/firmware/makera/adapter.ts): 0.01 to 10 mm,
# speed scale 0.01 to 0.25. One axis per jog, as the adapter sends it.
JOG = re.compile(r"\$J ([XYZ])(-?\d{1,2}(?:\.\d{1,4})?) F(\d(?:\.\d{1,4})?|\.\d{1,4})")
JOG_MIN_MM, JOG_MAX_MM = 0.01, 10.0
JOG_MIN_SCALE, JOG_MAX_SCALE = 0.01, 0.25

UNLOCK = b"$X"
RESET = b"reset"


@dataclass(frozen=True)
class RelayState:
    """What the relay knows when a screen's frame arrives."""

    machine_linked: bool
    pilot_connected: bool
    last_transfer_age_s: float | None  # seconds since the pilot's last file frame, None if never
    program_running: bool  # the last status report carried P:


def program_busy(state: RelayState) -> bool:
    """True while the pilot sends a program or the machine plays one."""
    if state.program_running:
        return True
    return (
        state.pilot_connected
        and state.last_transfer_age_s is not None
        and state.last_transfer_age_s < TRANSFER_QUIET_S
    )


def manual_allowed(state: RelayState) -> bool:
    """Jog, unlock and reset from a screen."""
    return state.machine_linked and not program_busy(state)


def is_file_frame(ftype: int) -> bool:
    return FILE_FIRST <= ftype <= FILE_LAST


def valid_jog(text: str) -> bool:
    match = JOG.fullmatch(text)
    if not match:
        return False
    distance, scale = abs(float(match.group(2))), float(match.group(3))
    return JOG_MIN_MM <= distance <= JOG_MAX_MM and JOG_MIN_SCALE <= scale <= JOG_MAX_SCALE


def screen_frame_verdict(ftype: int, payload: bytes, state: RelayState) -> str:
    """'forward' or the reason a screen's frame is dropped.

    Stop (the halt control frame) is forwarded whenever the machine is linked, whatever the
    pilot does. Status queries are read-only and always forwarded. Everything else a screen
    may send is a manual command, forwarded only when `manual_allowed`.
    """
    if not state.machine_linked:
        return "no machine"
    if ftype == CONTROL:
        if payload in (b"\x18", b"?"):
            return "forward"
        return "control frame not allowed"
    if ftype != COMMAND:
        return "frame type not allowed"
    text = payload.decode("latin-1").strip()
    manual = text.encode() in (UNLOCK, RESET) or valid_jog(text)
    if not manual:
        return "command not allowed"
    if not manual_allowed(state):
        return "a program is being sent or played"
    return "forward"
