"""Who may do what through the relay. Pure: no sockets, no clocks, no USB.

The Mac (the pilot) drives the machine. A screen reads what the machine says and may always
stop it. It may jog, unlock and reset only while nobody is sending or playing a program: no
file transfer from the pilot for TRANSFER_QUIET_S seconds, no other command from the pilot for
PILOT_QUIET_S seconds, no program progress (P:) in the last status report, and a recent status
that shows the machine at rest (Idle or Alarm). A jog also needs Idle and millimetres: the
screen's distances are in millimetres, and the controller reads them in its own unit mode.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from makera import COMMAND, CONTROL, FILE_FIRST, FILE_LAST, STATUS_QUERY

TRANSFER_QUIET_S = 5.0
PILOT_QUIET_S = 2.0
STATUS_FRESH_S = 2.0
AT_REST = ("Idle", "Alarm")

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
    machine_state: str | None = None  # the last status report's state, None if none yet
    status_age_s: float | None = None  # seconds since that report, None if none yet
    inch: bool | None = None  # the last status report's unit mode (G20), None if unknown
    last_pilot_command_age_s: float | None = None  # seconds since the pilot's last command, None if never


def program_busy(state: RelayState) -> bool:
    """True while the pilot sends a program or the machine plays one."""
    if state.program_running:
        return True
    return (
        state.pilot_connected
        and state.last_transfer_age_s is not None
        and state.last_transfer_age_s < TRANSFER_QUIET_S
    )


def pilot_active(state: RelayState) -> bool:
    """True while the pilot has just sent a command (a jog, a play): its motion is not the screen's."""
    return (
        state.pilot_connected
        and state.last_pilot_command_age_s is not None
        and state.last_pilot_command_age_s < PILOT_QUIET_S
    )


def at_rest(state: RelayState) -> bool:
    """A recent status report shows the machine at rest."""
    return (
        state.status_age_s is not None
        and state.status_age_s < STATUS_FRESH_S
        and state.machine_state in AT_REST
    )


def manual_allowed(state: RelayState) -> bool:
    """Jog, unlock and reset from a screen."""
    return state.machine_linked and not program_busy(state) and not pilot_active(state) and at_rest(state)


def is_pilot_query(ftype: int, payload: bytes) -> bool:
    """OpenSpindle's read-only polls: the status query and `diagnose`, sent every second."""
    return (ftype, payload) == STATUS_QUERY or (ftype == COMMAND and payload.strip() == b"diagnose")


def manual_refusal(state: RelayState) -> str | None:
    """Why a screen's jog, unlock and reset are refused now, or None when they are allowed."""
    if not state.machine_linked:
        return "No machine"
    if program_busy(state):
        return "A program is being sent or played"
    if pilot_active(state):
        return "The Mac has just sent a command"
    if not at_rest(state):
        return "The machine is not at rest"
    return None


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
    jog = valid_jog(text)
    if not jog and text.encode() not in (UNLOCK, RESET):
        return "command not allowed"
    if program_busy(state):
        return "a program is being sent or played"
    if pilot_active(state):
        return "the pilot has just sent a command"
    if not at_rest(state):
        return "the machine is not at rest"
    if jog and state.machine_state != "Idle":
        return "jog needs Idle"
    if jog and state.inch is not False:
        return "the controller's unit mode is inches or unknown"
    return "forward"
