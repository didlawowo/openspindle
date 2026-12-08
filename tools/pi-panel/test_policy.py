import pytest

import makera
import policy


def _relay_state(
    machine_linked: bool = True,
    pilot_connected: bool = False,
    last_transfer_age_s: float | None = None,
    program_running: bool = False,
) -> policy.RelayState:
    return policy.RelayState(
        machine_linked=machine_linked,
        pilot_connected=pilot_connected,
        last_transfer_age_s=last_transfer_age_s,
        program_running=program_running,
        machine_state="Idle",
        status_age_s=0.0,
        inch=False,
    )


IDLE = _relay_state()
PILOT_SENDING = _relay_state(pilot_connected=True, last_transfer_age_s=0.5)
PROGRAM_RUNNING = _relay_state(program_running=True)
BOTH_BUSY = _relay_state(pilot_connected=True, last_transfer_age_s=0.5, program_running=True)
TRANSFER_QUIET = _relay_state(pilot_connected=True, last_transfer_age_s=policy.TRANSFER_QUIET_S)
PILOT_DISCONNECTED = _relay_state(pilot_connected=False, last_transfer_age_s=0.5)
NEVER_TRANSFER = _relay_state(pilot_connected=True, last_transfer_age_s=None)
NO_MACHINE = _relay_state(machine_linked=False)


@pytest.mark.parametrize(
    "busy_state",
    [IDLE, PILOT_SENDING, PROGRAM_RUNNING, BOTH_BUSY],
    ids=["repos", "pilote_envoie", "programme_en_cours", "les_deux"],
)
def test_stop_passes_while_the_pilot_sends_a_file_or_a_program_is_running(busy_state):
    assert policy.screen_frame_verdict(makera.CONTROL, makera.HALT[1], busy_state) == "forward"


@pytest.mark.parametrize(
    "busy_state",
    [IDLE, PILOT_SENDING, PROGRAM_RUNNING, BOTH_BUSY],
    ids=["repos", "pilote_envoie", "programme_en_cours", "les_deux"],
)
def test_status_query_passes_while_the_machine_is_linked(busy_state):
    assert policy.screen_frame_verdict(makera.CONTROL, makera.STATUS_QUERY[1], busy_state) == "forward"


@pytest.mark.parametrize(
    "ftype,payload",
    [
        (makera.CONTROL, makera.HALT[1]),
        (makera.CONTROL, makera.STATUS_QUERY[1]),
        (makera.COMMAND, policy.UNLOCK),
        (makera.FILE_FIRST, b"donnee"),
    ],
    ids=["stop", "interrogation", "commande", "fichier"],
)
def test_no_frame_passes_without_a_machine(ftype, payload):
    assert policy.screen_frame_verdict(ftype, payload, NO_MACHINE) == "no machine"


@pytest.mark.parametrize(
    "payload",
    [
        policy.UNLOCK,
        policy.RESET,
        b"$J X1 F0.1",
        b"$J Z-0.1 F0.25",
        b"$J Y10 F0.02",
    ],
    ids=["deverrouillage", "reset", "jog_x", "jog_z", "jog_y"],
)
def test_manual_commands_pass_when_no_program_is_sent_or_played(payload):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, IDLE) == "forward"


@pytest.mark.parametrize(
    "payload",
    [policy.UNLOCK, policy.RESET, b"$J X1 F0.1"],
    ids=["deverrouillage", "reset", "jog"],
)
@pytest.mark.parametrize(
    "busy_state",
    [PILOT_SENDING, PROGRAM_RUNNING, BOTH_BUSY],
    ids=["pilote_envoie", "programme_en_cours", "les_deux"],
)
def test_manual_commands_are_refused_while_a_program_is_sent_or_played(payload, busy_state):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, busy_state) == "a program is being sent or played"


@pytest.mark.parametrize(
    "payload",
    [policy.UNLOCK, policy.RESET, b"$J X1 F0.1"],
    ids=["deverrouillage", "reset", "jog"],
)
@pytest.mark.parametrize(
    "quiet_state",
    [TRANSFER_QUIET, PILOT_DISCONNECTED, NEVER_TRANSFER],
    ids=["transfert_calme", "pilote_deconnecte", "jamais_transfert"],
)
def test_manual_commands_pass_when_the_pilot_is_not_sending(payload, quiet_state):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, quiet_state) == "forward"


@pytest.mark.parametrize(
    "payload",
    [
        b"$J X0.01 F0.01",
        b"$J X10 F0.25",
        b"$J X-10 F0.25",
        b"$J X-0.01 F0.01",
    ],
    ids=["min_mm_min_vitesse", "max_mm_max_vitesse", "max_negatif", "min_negatif"],
)
def test_jog_limits_pass(payload):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, IDLE) == "forward"


@pytest.mark.parametrize(
    "payload",
    [
        b"$J X10.5 F0.1",
        b"$J X50 F0.1",
        b"$J X0 F0.1",
        b"$J X1 F0.5",
        b"$J X1 Y1 F0.1",
    ],
    ids=["au_dessus_10", "beaucoup", "sous_0_01", "vitesse_0_5", "deux_axes"],
)
def test_invalid_jogs_are_refused(payload):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, IDLE) == "command not allowed"


@pytest.mark.parametrize(
    "payload",
    [b"G0 X10", b"M3 S1000", b"play /sd/x.nc"],
    ids=["g0", "m3", "lecture"],
)
def test_other_commands_are_refused(payload):
    assert policy.screen_frame_verdict(makera.COMMAND, payload, IDLE) == "command not allowed"


@pytest.mark.parametrize(
    "ftype",
    list(range(makera.FILE_FIRST, makera.FILE_LAST + 1)),
    ids=[f"fichier_{ftype:02x}" for ftype in range(makera.FILE_FIRST, makera.FILE_LAST + 1)],
)
def test_file_frames_are_refused(ftype):
    assert policy.screen_frame_verdict(ftype, b"donnee", IDLE) == "frame type not allowed"


@pytest.mark.parametrize(
    "payload",
    [b"\x00", b"\x19", b"\x1a"],
    ids=["nul", "pause", "autre"],
)
def test_other_control_frames_are_refused(payload):
    assert policy.screen_frame_verdict(makera.CONTROL, payload, IDLE) == "control frame not allowed"


@pytest.mark.parametrize(
    "ftype",
    [makera.STATUS, makera.NORMAL_INFO, makera.RELAY_INFO],
    ids=["status", "info", "relais"],
)
def test_other_frame_types_are_refused(ftype):
    assert policy.screen_frame_verdict(ftype, b"donnee", IDLE) == "frame type not allowed"


@pytest.mark.parametrize(
    "busy_state,expected",
    [
        (IDLE, False),
        (PILOT_SENDING, True),
        (PROGRAM_RUNNING, True),
        (BOTH_BUSY, True),
        (TRANSFER_QUIET, False),
        (PILOT_DISCONNECTED, False),
        (NEVER_TRANSFER, False),
    ],
    ids=[
        "repos",
        "pilote_envoie",
        "programme_en_cours",
        "les_deux",
        "transfert_calme",
        "pilote_deconnecte",
        "jamais_transfert",
    ],
)
def test_program_busy_tracks_the_pilot_and_the_machine(busy_state, expected):
    assert policy.program_busy(busy_state) is expected


@pytest.mark.parametrize(
    "relay_state,expected",
    [
        (IDLE, True),
        (PILOT_SENDING, False),
        (PROGRAM_RUNNING, False),
        (BOTH_BUSY, False),
        (TRANSFER_QUIET, True),
        (PILOT_DISCONNECTED, True),
        (NEVER_TRANSFER, True),
        (NO_MACHINE, False),
    ],
    ids=[
        "repos",
        "pilote_envoie",
        "programme_en_cours",
        "les_deux",
        "transfert_calme",
        "pilote_deconnecte",
        "jamais_transfert",
        "sans_machine",
    ],
)
def test_manual_allowed_requires_a_linked_machine_and_no_program(relay_state, expected):
    assert policy.manual_allowed(relay_state) is expected
