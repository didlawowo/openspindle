// Tool changer (ATC) actuator for the Makera Z1.
//
// The ESP32 drives a TB6600 (step, direction, enable) that turns the collet
// lever through a pulley drive. At rest the lever sits on a limit switch: that
// is the "collet closed" position and the step origin. OPEN presses the lever
// (collet open, the tool can fall), CLOSE releases it. A second, optional
// switch confirms the collet is open.
//
// Line-based protocol over USB, described in docs/atc-actuator.md.
// Step generation never blocks: STOP and STATUS are accepted during a move.

#include <Arduino.h>
#include <AccelStepper.h>
#include <Preferences.h>
#include <esp_system.h>

#ifndef ATC_FW_VERSION
#define ATC_FW_VERSION "dev"
#endif

namespace {

// Pins (docs/atc-actuator.md, Wiring).
constexpr uint8_t PIN_STEP = 25;
constexpr uint8_t PIN_DIR = 26;
constexpr uint8_t PIN_ENA = 27;
constexpr uint8_t PIN_HOME = 32;         // "collet closed" switch
constexpr uint8_t PIN_OPEN_SENSOR = 33;  // "collet open" switch (optional)

constexpr size_t CMD_LINE_MAX = 96;
constexpr size_t ID_MAX = 9;                 // digits of a command id
constexpr uint32_t ENABLE_SETTLE_MS = 5;     // TB6600 delay between enable and first step
constexpr uint32_t DEBOUNCE_US = 2000;       // a switch must stay stable for 2 ms
constexpr size_t NVS_KEY_MAX = 15;           // NVS key name limit
constexpr uint32_t OPEN_CONFIRM_MS = 50;     // wait for the "collet open" switch after the last step

// ---------------------------------------------------------------- settings

struct ParamDef {
  const char *key;  // protocol name
  const char *nvs;  // NVS name, at most 15 characters
  int32_t def;
  int32_t min;
  int32_t max;
};

// Cautious defaults: the real values are measured on the bench.
constexpr ParamDef PARAM_DEFS[] = {
    {"open_steps", "open_steps", 800, 1, 200000},           // steps between closed and open
    {"speed", "speed", 1600, 10, 20000},                    // steps/s when opening and closing
    {"accel", "accel", 4000, 10, 200000},                   // steps/s²
    {"home_speed", "home_speed", 400, 10, 5000},            // steps/s while homing
    {"home_max_steps", "home_max", 1200, 10, 400000},       // longest travel to find home
    {"home_backoff_max", "home_backoff", 100, 1, 100000},   // longest travel to clear the switch
    {"home_overtravel", "home_overtr", 20, 0, 1000},        // steps past the trip point (rest, switch pressed)
    {"switch_clear_steps", "sw_clear", 80, 1, 100000},      // travel past which the switch must be free
    {"move_timeout_ms", "move_tmo", 3000, 100, 120000},     // margin added to a move's expected duration
    {"dir_invert", "dir_inv", 0, 0, 1},                     // 1 reverses the motor
    {"ena_on_level", "ena_on", 0, 0, 1},                    // PIN_ENA level that enables the motor
    {"home_active_level", "home_level", 0, 0, 1},           // level read with the home switch pressed
    {"open_sensor_enabled", "osens_en", 0, 0, 1},           // 1 requires the "collet open" switch
    {"open_sensor_active_level", "osens_level", 0, 0, 1},   // level read when it is pressed
    {"idle_disable", "idle_dis", 1, 0, 1},                  // 1 disables the motor when closed at rest
    {"debug", "debug", 0, 0, 1},                            // 1 writes "#" diagnostic lines
};
constexpr size_t PARAM_COUNT = sizeof(PARAM_DEFS) / sizeof(PARAM_DEFS[0]);

constexpr size_t constLen(const char *s) { return *s ? 1 + constLen(s + 1) : 0; }

constexpr bool nvsKeysFit(size_t i = 0) {
  return i >= PARAM_COUNT || (constLen(PARAM_DEFS[i].nvs) <= NVS_KEY_MAX && nvsKeysFit(i + 1));
}
static_assert(nvsKeysFit(), "an NVS name exceeds 15 characters: SAVE would fail");

int32_t values[PARAM_COUNT];

// Wiring settings: direction and polarities, specific to the build. DEFAULTS keeps them.
bool isWiring(const char *key) {
  return strcmp(key, "dir_invert") == 0 || strcmp(key, "ena_on_level") == 0 ||
         strcmp(key, "home_active_level") == 0 || strcmp(key, "open_sensor_enabled") == 0 ||
         strcmp(key, "open_sensor_active_level") == 0;
}

int findParam(const char *key) {
  for (size_t i = 0; i < PARAM_COUNT; ++i) {
    if (strcmp(PARAM_DEFS[i].key, key) == 0) return static_cast<int>(i);
  }
  return -1;
}

int32_t P(const char *key) {
  int i = findParam(key);
  return i < 0 ? 0 : values[i];
}

Preferences prefs;

void loadParams() {
  prefs.begin("atc", true);
  for (size_t i = 0; i < PARAM_COUNT; ++i) {
    const ParamDef &d = PARAM_DEFS[i];
    int32_t v = prefs.getInt(d.nvs, d.def);
    values[i] = (v < d.min || v > d.max) ? d.def : v;
  }
  prefs.end();
}

bool saveParams() {
  if (!prefs.begin("atc", false)) return false;
  bool ok = true;
  for (size_t i = 0; i < PARAM_COUNT; ++i) {
    if (prefs.putInt(PARAM_DEFS[i].nvs, values[i]) != sizeof(int32_t)) ok = false;
  }
  prefs.end();
  return ok;
}

// ---------------------------------------------------------------- switches

// Debounce: the value changes only after DEBOUNCE_US of stable reads.
struct Debounced {
  uint8_t pin;
  int stable;
  int last;
  uint32_t since;

  void begin() {
    stable = last = digitalRead(pin);
    since = micros();
  }
  void update() {
    int now = digitalRead(pin);
    if (now != last) {
      last = now;
      since = micros();
      return;
    }
    if (now != stable && micros() - since >= DEBOUNCE_US) stable = now;
  }
};

Debounced homeInput{PIN_HOME, 1, 1, 0};
Debounced openInput{PIN_OPEN_SENSOR, 1, 1, 0};

bool homePressed() { return homeInput.stable == P("home_active_level"); }

bool openSensorEnabled() { return P("open_sensor_enabled") != 0; }

bool openSensorPressed() { return openSensorEnabled() && openInput.stable == P("open_sensor_active_level"); }

// ---------------------------------------------------------------- state

enum class State { UNHOMED, HOMING, CLOSED, OPENING, OPEN, CLOSING, FAULT };

const char *stateName(State s) {
  switch (s) {
    case State::UNHOMED: return "UNHOMED";
    case State::HOMING: return "HOMING";
    case State::CLOSED: return "CLOSED";
    case State::OPENING: return "OPENING";
    case State::OPEN: return "OPEN";
    case State::CLOSING: return "CLOSING";
    case State::FAULT: return "FAULT";
  }
  return "?";
}

// Homing phases.
enum class HomePhase { NONE, BACKOFF, APPROACH, SETTLE };

AccelStepper stepper(AccelStepper::DRIVER, PIN_STEP, PIN_DIR);

State state = State::UNHOMED;
HomePhase homePhase = HomePhase::NONE;
const char *fault = "none";
bool motorOn = false;

// The moving command: its id and verb, for DONE / ERR.
char activeId[ID_MAX + 1] = "-";
char activeVerb[12] = "";
uint32_t phaseStartMs = 0;
uint32_t phaseTimeoutMs = 0;
uint32_t arrivedMs = 0;  // end of an opening's steps, 0 until reached
long phaseStartPos = 0;

bool debugOn() { return P("debug") != 0; }

void dbg(const char *fmt, ...) {
  if (!debugOn()) return;
  char buf[128];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  Serial.print("# ");
  Serial.println(buf);
}

void setMotor(bool on) {
  int level = P("ena_on_level");
  digitalWrite(PIN_ENA, on ? level : !level);
  if (on && !motorOn) delay(ENABLE_SETTLE_MS);
  motorOn = on;
}

// Sets the direction pin before the first step: the TB6600 needs a few
// microseconds between a direction change and the pulse.
void presetDir(bool positive) {
  bool level = positive ^ (P("dir_invert") != 0);
  digitalWrite(PIN_DIR, level);
  delayMicroseconds(10);
}

void applyMotion() {
  stepper.setPinsInverted(P("dir_invert") != 0, false, false);
  stepper.setMaxSpeed(P("speed"));
  stepper.setAcceleration(P("accel"));
}

// Actual homing speed: AccelStepper caps it at `speed`.
long homeSpeed() { return min(P("home_speed"), P("speed")); }

void reply(const char *kind, const char *id, const char *verb, const char *rest = nullptr) {
  Serial.print(kind);
  Serial.print(' ');
  Serial.print(id);
  Serial.print(' ');
  Serial.print(verb);
  if (rest && *rest) {
    Serial.print(' ');
    Serial.print(rest);
  }
  Serial.println();
}

// Starts a move phase, timed out after its expected duration plus the
// `move_timeout_ms` margin.
void beginPhase(long steps, long stepsPerSecond) {
  phaseStartMs = millis();
  phaseStartPos = stepper.currentPosition();
  uint32_t travelMs = static_cast<uint32_t>(steps * 1000L / max(stepsPerSecond, 1L));
  uint32_t rampMs = static_cast<uint32_t>(P("speed") * 1000L / max(P("accel"), 1));
  phaseTimeoutMs = static_cast<uint32_t>(P("move_timeout_ms")) + travelMs + rampMs;
}

void haltNow() {
  // Stop without deceleration: the speed drops to zero at the current step.
  stepper.setCurrentPosition(stepper.currentPosition());
  stepper.setSpeed(0);
}

void clearActive() {
  strcpy(activeId, "-");
  activeVerb[0] = 0;
}

// Ends the move in a fault and answers ERR to the current command.
void enterFault(const char *code) {
  haltNow();
  setMotor(false);
  homePhase = HomePhase::NONE;
  state = State::FAULT;
  fault = code;
  char rest[48];
  snprintf(rest, sizeof rest, "pos=%ld", stepper.currentPosition());
  reply("ERR", activeId, code, rest);
  Serial.print("EVT FAULT ");
  Serial.println(code);
  clearActive();
}

// Fault found before any move: the command gets ERR without ACK.
void refuseWithFault(const char *id, const char *code) {
  strncpy(activeId, id, ID_MAX);
  activeId[ID_MAX] = 0;
  enterFault(code);
}

void finishActive(State next) {
  state = next;
  if (next == State::CLOSED && P("idle_disable")) setMotor(false);
  char rest[48];
  snprintf(rest, sizeof rest, "pos=%ld", stepper.currentPosition());
  reply("DONE", activeId, activeVerb, rest);
  clearActive();
}

void startActive(const char *id, const char *verb) {
  strncpy(activeId, id, ID_MAX);
  activeId[ID_MAX] = 0;
  strncpy(activeVerb, verb, sizeof activeVerb - 1);
  activeVerb[sizeof activeVerb - 1] = 0;
  reply("ACK", activeId, activeVerb);
}

bool moving() {
  return state == State::HOMING || state == State::OPENING || state == State::CLOSING;
}

// ---------------------------------------------------------------- moves

// Past this position, the lever must have left the home switch.
long clearPosition() { return P("home_overtravel") + P("switch_clear_steps"); }

// Travel consistency. Homing starts from an unknown position: its travels stay
// in the order of the opening travel, so that a reversed motor or an unplugged
// switch does not push the lever far. The backoff goes no further than the
// travel at which the switch must be free.
const char *configError() {
  if (P("open_steps") <= clearPosition()) return "open_steps<=home_overtravel+switch_clear_steps";
  if (P("home_backoff_max") > clearPosition()) return "home_backoff_max>home_overtravel+switch_clear_steps";
  if (P("home_max_steps") > 2 * P("open_steps")) return "home_max_steps>2*open_steps";
  return nullptr;
}

void startHome(const char *id) {
  const char *bad = configError();
  if (bad) {
    reply("ERR", id, "BAD_CONFIG", bad);
    return;
  }
  // Collet read open before any step: stuck lever or wrong polarity, not a reversed motor.
  if (openSensorPressed()) {
    reply("ERR", id, "OPEN_SENSOR_ACTIVE");
    return;
  }
  startActive(id, "HOME");
  applyMotion();
  setMotor(true);
  state = State::HOMING;
  fault = "none";
  if (homePressed()) {
    // The lever is already on the switch: back off first, so that home is
    // always found approaching from the same side.
    homePhase = HomePhase::BACKOFF;
    beginPhase(P("home_backoff_max"), homeSpeed());
    presetDir(true);
    stepper.setSpeed(homeSpeed());
    dbg("home backoff");
  } else {
    homePhase = HomePhase::APPROACH;
    beginPhase(P("home_max_steps"), homeSpeed());
    presetDir(false);
    stepper.setSpeed(-homeSpeed());
    dbg("home approach");
  }
}

void runHome() {
  // Collet open while homing: the motor turns the wrong way.
  if (openSensorPressed()) {
    enterFault("OVERTRAVEL");
    return;
  }
  long travelled = labs(stepper.currentPosition() - phaseStartPos);
  switch (homePhase) {
    case HomePhase::BACKOFF:
      if (!homePressed()) {
        homePhase = HomePhase::APPROACH;
        beginPhase(P("home_max_steps"), homeSpeed());
        presetDir(false);
        stepper.setSpeed(-homeSpeed());
        dbg("home approach after backoff");
        return;
      }
      if (travelled >= P("home_backoff_max")) {
        enterFault("SWITCH_STUCK");
        return;
      }
      stepper.runSpeed();
      return;
    case HomePhase::APPROACH:
      if (homePressed()) {
        // Home at the trip point; rest is a little further, switch firmly pressed.
        stepper.setCurrentPosition(P("home_overtravel"));
        homePhase = HomePhase::SETTLE;
        applyMotion();
        stepper.moveTo(0);
        beginPhase(P("home_overtravel"), P("speed"));
        dbg("home switch found");
        return;
      }
      if (travelled >= P("home_max_steps")) {
        enterFault("HOME_NOT_FOUND");
        return;
      }
      stepper.runSpeed();
      return;
    case HomePhase::SETTLE:
      if (stepper.distanceToGo() == 0) {
        homePhase = HomePhase::NONE;
        if (!homePressed()) {
          enterFault("POSITION_LOST");
          return;
        }
        finishActive(State::CLOSED);
        return;
      }
      stepper.run();
      return;
    case HomePhase::NONE:
      return;
  }
}

void startMove(const char *id, const char *verb, long target, State during) {
  startActive(id, verb);
  applyMotion();
  setMotor(true);
  presetDir(target > stepper.currentPosition());
  stepper.moveTo(target);
  arrivedMs = 0;
  state = during;
  beginPhase(labs(target - stepper.currentPosition()), P("speed"));
}

void runMove() {
  long pos = stepper.currentPosition();
  if (state == State::OPENING && pos > clearPosition() && homePressed()) {
    // The switch stays pressed while the lever moves away from it.
    enterFault("SWITCH_STUCK");
    return;
  }
  if (state == State::CLOSING && pos > clearPosition() && homePressed()) {
    // Switch found too early: the lever was not where the board thought, steps
    // were lost while opening.
    enterFault("POSITION_LOST");
    return;
  }
  if (stepper.distanceToGo() != 0) {
    stepper.run();
    return;
  }
  if (state == State::OPENING) {
    if (openSensorEnabled() && !openSensorPressed()) {
      // The switch closes on the last steps: give it time to pass the debounce
      // before concluding.
      if (arrivedMs == 0) arrivedMs = max(millis(), 1UL);
      if (millis() - arrivedMs < OPEN_CONFIRM_MS) return;
      enterFault("OPEN_NOT_CONFIRMED");
      return;
    }
    finishActive(State::OPEN);
    return;
  }
  // Back at rest: the switch must be pressed, otherwise steps were lost.
  if (!homePressed()) {
    enterFault("POSITION_LOST");
    return;
  }
  finishActive(State::CLOSED);
}

void runMotion() {
  if (!moving()) return;
  if (millis() - phaseStartMs > phaseTimeoutMs) {
    enterFault("MOVE_TIMEOUT");
    return;
  }
  if (state == State::HOMING) {
    runHome();
    return;
  }
  runMove();
}

// ---------------------------------------------------------------- commands

void sendStatus(const char *id) {
  char rest[160];
  snprintf(rest, sizeof rest, "state=%s pos=%ld target=%ld home=%d open_sensor=%d motor=%s fault=%s",
           stateName(state), stepper.currentPosition(), stepper.targetPosition(), homePressed() ? 1 : 0,
           openSensorPressed() ? 1 : 0, motorOn ? "on" : "off", fault);
  reply("DONE", id, "STATUS", rest);
}

void cmdGet(const char *id, const char *key) {
  if (key && *key) {
    int i = findParam(key);
    if (i < 0) {
      reply("ERR", id, "UNKNOWN_PARAM", key);
      return;
    }
    char rest[64];
    snprintf(rest, sizeof rest, "%s=%ld", PARAM_DEFS[i].key, static_cast<long>(values[i]));
    reply("DONE", id, "GET", rest);
    return;
  }
  // Without a key: one line per setting, then DONE.
  for (size_t i = 0; i < PARAM_COUNT; ++i) {
    const ParamDef &d = PARAM_DEFS[i];
    Serial.printf("PARAM %s=%ld default=%ld min=%ld max=%ld\n", d.key, static_cast<long>(values[i]),
                  static_cast<long>(d.def), static_cast<long>(d.min), static_cast<long>(d.max));
  }
  reply("DONE", id, "GET");
}

// A wiring change (direction, polarities) makes the position uncertain.
void forgetPosition() {
  setMotor(false);
  if (state != State::FAULT) state = State::UNHOMED;
}

void cmdSet(const char *id, const char *key, const char *value) {
  if (!key || !*key || !value || !*value) {
    reply("ERR", id, "BAD_ARGUMENT", "usage: SET <key> <value>");
    return;
  }
  int i = findParam(key);
  if (i < 0) {
    reply("ERR", id, "UNKNOWN_PARAM", key);
    return;
  }
  const ParamDef &d = PARAM_DEFS[i];
  char *end = nullptr;
  long v = strtol(value, &end, 10);
  if (*end != 0 || v < d.min || v > d.max) {
    char rest[64];
    snprintf(rest, sizeof rest, "%s range=%ld..%ld", key, static_cast<long>(d.min), static_cast<long>(d.max));
    reply("ERR", id, "OUT_OF_RANGE", rest);
    return;
  }
  bool wiring = isWiring(key);
  // Collet open: disabling the motor would release the lever uncontrolled, and
  // changing the geometry would skew the checks while closing.
  bool geometry = strcmp(key, "open_steps") == 0 || strcmp(key, "home_overtravel") == 0 ||
                  strcmp(key, "switch_clear_steps") == 0;
  if ((wiring || geometry) && state == State::OPEN) {
    reply("ERR", id, "NOT_CLOSED", "CLOSE first");
    return;
  }
  values[i] = v;
  if (wiring) forgetPosition();
  char rest[64];
  snprintf(rest, sizeof rest, "%s=%ld", d.key, static_cast<long>(values[i]));
  reply("DONE", id, "SET", rest);
}

void cmdStop(const char *id) {
  bool wasMoving = moving();
  if (wasMoving) {
    haltNow();
    homePhase = HomePhase::NONE;
    reply("ERR", activeId, "STOPPED");
    clearActive();
  }
  setMotor(false);
  // After a stop, the lever position is no longer guaranteed. A fault stays a fault.
  if (state != State::FAULT) state = State::UNHOMED;
  char rest[48];
  snprintf(rest, sizeof rest, "was=%s state=%s", wasMoving ? "moving" : "idle", stateName(state));
  reply("DONE", id, "STOP", rest);
}

// Move already satisfied: the same ACK then DONE as a move.
void alreadyThere(const char *id, const char *verb) {
  startActive(id, verb);
  char rest[48];
  snprintf(rest, sizeof rest, "pos=%ld already", stepper.currentPosition());
  reply("DONE", activeId, verb, rest);
  clearActive();
}

void cmdOpen(const char *id) {
  if (state == State::FAULT) return reply("ERR", id, "FAULTED", fault);
  if (state == State::OPEN) return alreadyThere(id, "OPEN");
  if (state != State::CLOSED) return reply("ERR", id, "NOT_HOMED", stateName(state));
  const char *bad = configError();
  if (bad) return reply("ERR", id, "BAD_CONFIG", bad);
  // Motor disabled at rest: the lever may have moved since it last closed.
  if (!homePressed()) return refuseWithFault(id, "POSITION_LOST");
  startMove(id, "OPEN", P("open_steps"), State::OPENING);
}

void cmdClose(const char *id) {
  if (state == State::FAULT) return reply("ERR", id, "FAULTED", fault);
  if (state == State::CLOSED) return alreadyThere(id, "CLOSE");
  if (state != State::OPEN) return reply("ERR", id, "NOT_HOMED", stateName(state));
  startMove(id, "CLOSE", 0, State::CLOSING);
}

void handleLine(char *line) {
  // Format: [<id>] <VERB> [arguments]. The id is an optional integer of at most
  // 9 digits, echoed in ACK, DONE and ERR; without one, the reply carries "-".
  char *save = nullptr;
  char *tok = strtok_r(line, " \t", &save);
  if (!tok) return;
  char idBuf[ID_MAX + 1] = "-";
  if (isdigit(static_cast<unsigned char>(tok[0]))) {
    size_t len = strlen(tok);
    bool digits = true;
    for (size_t k = 0; k < len; ++k) digits = digits && isdigit(static_cast<unsigned char>(tok[k]));
    if (!digits || len > ID_MAX) {
      // A malformed STOP still stops: stopping does not depend on the id.
      char *next = strtok_r(nullptr, " \t", &save);
      if (next && strcasecmp(next, "STOP") == 0) return cmdStop("-");
      reply("ERR", "-", "BAD_ARGUMENT", "id must be 1-9 digits");
      return;
    }
    strcpy(idBuf, tok);
    tok = strtok_r(nullptr, " \t", &save);
    if (!tok) {
      reply("ERR", idBuf, "BAD_ARGUMENT", "missing command");
      return;
    }
  }
  for (char *c = tok; *c; ++c) *c = toupper(static_cast<unsigned char>(*c));
  const char *id = idBuf;
  char *a1 = strtok_r(nullptr, " \t", &save);
  char *a2 = strtok_r(nullptr, " \t", &save);
  dbg("cmd id=%s verb=%s", id, tok);

  if (strcmp(tok, "STOP") == 0) return cmdStop(id);
  if (strcmp(tok, "STATUS") == 0) return sendStatus(id);
  if (strcmp(tok, "PING") == 0) return reply("DONE", id, "PING", "atc-z1 fw=" ATC_FW_VERSION);

  // Everything else waits for the current move to end.
  if (moving()) return reply("ERR", id, "BUSY", stateName(state));

  if (strcmp(tok, "HOME") == 0) {
    if (state == State::FAULT) return reply("ERR", id, "FAULTED", fault);
    if (state == State::OPEN) return reply("ERR", id, "NOT_CLOSED", "CLOSE first");
    return startHome(id);
  }
  if (strcmp(tok, "OPEN") == 0) return cmdOpen(id);
  if (strcmp(tok, "CLOSE") == 0) return cmdClose(id);
  if (strcmp(tok, "CLEAR") == 0) {
    if (state == State::FAULT) state = State::UNHOMED;
    fault = "none";
    char rest[32];
    snprintf(rest, sizeof rest, "state=%s", stateName(state));
    return reply("DONE", id, "CLEAR", rest);
  }
  if (strcmp(tok, "GET") == 0) return cmdGet(id, a1);
  if (strcmp(tok, "SET") == 0) return cmdSet(id, a1, a2);
  if (strcmp(tok, "SAVE") == 0) {
    if (!saveParams()) return reply("ERR", id, "SAVE_FAILED");
    return reply("DONE", id, "SAVE");
  }
  if (strcmp(tok, "DEFAULTS") == 0) {
    if (state == State::OPEN) return reply("ERR", id, "NOT_CLOSED", "CLOSE first");
    for (size_t i = 0; i < PARAM_COUNT; ++i) {
      if (!isWiring(PARAM_DEFS[i].key)) values[i] = PARAM_DEFS[i].def;
    }
    forgetPosition();
    return reply("DONE", id, "DEFAULTS", "wiring kept, not saved");
  }
  reply("ERR", id, "UNKNOWN_COMMAND", tok);
}

char lineBuf[CMD_LINE_MAX + 1];
size_t lineLen = 0;
bool lineOverflow = false;

void pollSerial() {
  while (Serial.available()) {
    char c = static_cast<char>(Serial.read());
    if (c == '\r') continue;
    if (c != '\n') {
      if (lineLen < CMD_LINE_MAX) {
        lineBuf[lineLen++] = c;
      } else {
        lineOverflow = true;
      }
      continue;
    }
    if (lineOverflow) {
      reply("ERR", "-", "LINE_TOO_LONG");
    } else {
      lineBuf[lineLen] = 0;
      handleLine(lineBuf);
    }
    lineLen = 0;
    lineOverflow = false;
    // One line at a time: the move gets control back between two commands.
    return;
  }
}

const char *resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "poweron";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_EXT: return "external";
    case ESP_RST_DEEPSLEEP: return "deepsleep";
    default: return "other";
  }
}

}  // namespace

void setup() {
  loadParams();
  // Motor disabled before anything else: nothing moves at boot.
  pinMode(PIN_ENA, OUTPUT);
  motorOn = true;
  setMotor(false);
  pinMode(PIN_STEP, OUTPUT);
  digitalWrite(PIN_STEP, LOW);
  pinMode(PIN_DIR, OUTPUT);
  pinMode(PIN_HOME, INPUT_PULLUP);
  pinMode(PIN_OPEN_SENSOR, INPUT_PULLUP);
  homeInput.begin();
  openInput.begin();
  stepper.setMinPulseWidth(5);
  applyMotion();

  // Transmit buffer: a reply does not block step generation.
  Serial.setTxBufferSize(1024);
  Serial.begin(115200);
  // The boot loader writes on the same port: the greeting starts with a newline
  // to stand apart from those bytes.
  delay(50);
  Serial.println();
  Serial.printf("HELLO atc-z1 fw=%s reset=%s state=%s\n", ATC_FW_VERSION, resetReason(), stateName(state));
}

void loop() {
  homeInput.update();
  openInput.update();
  pollSerial();
  runMotion();
}
