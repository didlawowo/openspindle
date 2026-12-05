# Panel

The **Panel** tab shows the machine in the size of a 4-inch touch screen, 480 × 320, for following a job and jogging from one small view. It shows the same machine state as the rest of the app, over the same connection, so it reads and controls whichever device the app is connected to, the simulators included.

- **Follow**: the device's name and state, the work position of X, Y and Z, and of A when the machine reports one, the running job's name, phase and progress (line, percentage and elapsed time, as the Job tab shows them), and the tool in the spindle with the one the machine asks for during a tool change.
- **Controls**: the Device page's jog card as it is there, with the same steps, speeds, homing and go-to moves, each disabled with the reason the machine would refuse it.
- Under both: Pause while the program runs, Resume while it waits, and Stop, which follows the machine's availability as everywhere in the app. Stop is the app's stop, not a hardware emergency stop.

The Panel never runs a program: Run stays on the Job tab. Nothing moves the machine without a press on one of its controls, and a command is never sent again by itself. The machine's spindle, vacuum, light and Reset stay on the Device page.
