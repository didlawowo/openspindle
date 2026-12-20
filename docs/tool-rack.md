# Tool rack

In Prepare, open the plate's Tools panel and choose **Configure example tool rack**. The Makera Z1 kit supplies an illustrative four-slot template, not measured factory positions. Measure the installed rack and edit every slot's machine X, Y and Z, its envelope size, approach Z, clearance direction and safe travel Z. Z uses the kit's nominal tool-tip registration; the boxes are approximate, not a calibrated model of any tool holder. Each slot can be empty or hold a tool from the workspace library.

The project keeps a rack snapshot per device (or the offline workspace). Plates on the same device share it, and changing the project's device loads that device's snapshot. Rack editing and assignment are workspace commands; they never send NC or move the machine. Remove the rack from the model when it is not installed.

The 3D viewer draws the slot envelopes in bed registration: blue for occupied, grey for empty. The diagnostics warn when a program's assigned tool is absent, or a slot envelope overlaps the stock or a fixture (including a rotary fixture). **Edit tool rack** opens the plate's Tools panel. The checks are advisory; the model does not certify clearance or change the current manual tool-change or Run behaviour. Approach and safe travel values are descriptive only.
