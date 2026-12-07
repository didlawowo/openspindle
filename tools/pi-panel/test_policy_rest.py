import pytest

import makera
import policy


JOG = b"$J X1 F0.1"
MANUAL_COMMANDS = [policy.UNLOCK, policy.RESET, JOG]
MANUAL_IDS = ["deverrouillage", "reset", "jog"]


def _relay_state(**kwargs) -> policy.RelayState:
    """État par défaut : machine liée, pilote inactif, statut Idle récent."""
    defaults = {
        "machine_linked": True,
        "pilot_connected": False,
        "last_transfer_age_s": None,
        "program_running": False,
        "machine_state": "Idle",
        "status_age_s": 0.0,
        "inch": False,
    }
    defaults.update(kwargs)
    return policy.RelayState(**defaults)


def test_jog_is_refused_when_controller_is_in_inches():
    state = _relay_state(inch=True)
    assert policy.screen_frame_verdict(makera.COMMAND, JOG, state) != "forward"


def test_jog_passes_when_controller_is_in_millimetres():
    state = _relay_state(inch=False)
    assert policy.screen_frame_verdict(makera.COMMAND, JOG, state) == "forward"


@pytest.mark.parametrize("payload", [policy.UNLOCK, policy.RESET], ids=["deverrouillage", "reset"])
def test_unlock_and_reset_pass_when_controller_is_in_inches(payload):
    state = _relay_state(inch=True)
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) == "forward"


def test_jog_is_refused_when_machine_is_in_alarm():
    state = _relay_state(machine_state="Alarm")
    assert policy.screen_frame_verdict(makera.COMMAND, JOG, state) != "forward"


@pytest.mark.parametrize("payload", [policy.UNLOCK, policy.RESET], ids=["deverrouillage", "reset"])
def test_unlock_and_reset_pass_when_machine_is_in_alarm(payload):
    state = _relay_state(machine_state="Alarm")
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) == "forward"


@pytest.mark.parametrize(
    "machine_state",
    ["Run", "Jog", "Home", "Hold"],
    ids=["en_marche", "jog", "prise_origine", "maintien"],
)
@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_are_refused_when_machine_state_is_not_idle_or_alarm(machine_state, payload):
    state = _relay_state(machine_state=machine_state)
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) != "forward"


@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_are_refused_when_there_is_no_status(payload):
    state = _relay_state(machine_state=None, status_age_s=None)
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) != "forward"


@pytest.mark.parametrize(
    "status_age_s",
    [policy.STATUS_FRESH_S, policy.STATUS_FRESH_S + 0.1],
    ids=["fraicheur_exacte", "trop_ancienne"],
)
@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_are_refused_when_status_is_not_fresh(status_age_s, payload):
    state = _relay_state(status_age_s=status_age_s)
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) != "forward"


@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_pass_when_status_is_just_fresh(payload):
    state = _relay_state(status_age_s=policy.STATUS_FRESH_S - 0.1)
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) == "forward"


@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_are_refused_when_pilot_command_is_recent(payload):
    state = _relay_state(
        pilot_connected=True,
        last_pilot_command_age_s=policy.PILOT_QUIET_S - 0.1,
    )
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) != "forward"


@pytest.mark.parametrize(
    "pilot_connected,last_pilot_command_age_s",
    [
        (True, policy.PILOT_QUIET_S),
        (True, policy.PILOT_QUIET_S + 0.1),
        (False, 0.0),
    ],
    ids=["silence_exact", "silence_au_dela", "pilote_deconnecte"],
)
@pytest.mark.parametrize("payload", MANUAL_COMMANDS, ids=MANUAL_IDS)
def test_manual_commands_pass_when_pilot_command_is_quiet_or_pilot_is_disconnected(
    pilot_connected,
    last_pilot_command_age_s,
    payload,
):
    state = _relay_state(
        pilot_connected=pilot_connected,
        last_pilot_command_age_s=last_pilot_command_age_s,
    )
    assert policy.screen_frame_verdict(makera.COMMAND, payload, state) == "forward"


@pytest.mark.parametrize(
    "state",
    [
        _relay_state(inch=True),
        _relay_state(machine_state="Run"),
        _relay_state(machine_state=None, status_age_s=None),
        _relay_state(status_age_s=policy.STATUS_FRESH_S),
        _relay_state(pilot_connected=True, last_pilot_command_age_s=0.0),
        _relay_state(program_running=True),
    ],
    ids=[
        "pouces",
        "en_marche",
        "sans_statut",
        "statut_ancien",
        "pilote_actif",
        "programme_en_cours",
    ],
)
def test_stop_passes_in_any_linked_machine_state(state):
    assert policy.screen_frame_verdict(makera.CONTROL, makera.HALT[1], state) == "forward"


@pytest.mark.parametrize(
    "state,expected",
    [
        (_relay_state(machine_state="Idle"), True),
        (_relay_state(machine_state="Alarm"), True),
        (_relay_state(machine_state="Run"), False),
        (_relay_state(machine_state="Jog"), False),
        (_relay_state(machine_state="Home"), False),
        (_relay_state(machine_state="Hold"), False),
        (_relay_state(machine_state=None, status_age_s=None), False),
        (_relay_state(status_age_s=policy.STATUS_FRESH_S), False),
        (_relay_state(status_age_s=policy.STATUS_FRESH_S - 0.1), True),
        (
            _relay_state(
                pilot_connected=True,
                last_pilot_command_age_s=policy.PILOT_QUIET_S - 0.1,
            ),
            False,
        ),
        (
            _relay_state(
                pilot_connected=True,
                last_pilot_command_age_s=policy.PILOT_QUIET_S,
            ),
            True,
        ),
        (
            _relay_state(
                pilot_connected=False,
                last_pilot_command_age_s=0.0,
            ),
            True,
        ),
    ],
    ids=[
        "repos",
        "alarme",
        "en_marche",
        "jog",
        "prise_origine",
        "maintien",
        "sans_statut",
        "statut_ancien",
        "statut_juste_frais",
        "pilote_recent",
        "pilote_silencieux",
        "pilote_deconnecte",
    ],
)
def test_manual_allowed_follows_machine_state_and_status_age_and_pilot_quiet(state, expected):
    assert policy.manual_allowed(state) is expected


@pytest.mark.parametrize("ftype,payload", [makera.STATUS_QUERY, (makera.COMMAND, b"diagnose")], ids=["statut", "diagnose"])
def test_openspindle_polls_do_not_count_as_pilot_commands(ftype, payload):
    assert policy.is_pilot_query(ftype, payload)


def test_jog_is_refused_when_the_unit_mode_is_unknown():
    assert policy.screen_frame_verdict(makera.COMMAND, JOG, _relay_state(inch=None)) != "forward"


@pytest.mark.parametrize(
    "ftype,payload",
    [(makera.COMMAND, JOG), (makera.COMMAND, policy.UNLOCK), (makera.COMMAND, b"diagnose2"), (makera.CONTROL, b"\x18")],
    ids=["jog", "deverrouillage", "autre_commande", "arret"],
)
def test_pilot_commands_are_not_polls(ftype, payload):
    assert not policy.is_pilot_query(ftype, payload)
