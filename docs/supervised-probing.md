# Supervised Z1 probe requests

OpenSpindle owns the controller connection. A local MCP client can ask for review of the single Outside corner already displayed in Job and read the resulting contacts. It cannot provide a program, start or stop the machine, acknowledge a fault, change a setting or request another point. The [simulator](scan-replay.md) has a separate server. Its raster and free point tools are unavailable here.

## Local setup

Use one trusted POSIX account, one OpenSpindle window and one client on the same host. Use a fresh private directory per session. Processes running as that account can read or forge records. Keep the directory out of shared, synced or network storage. The bridge is off by default.

From this checkout with Node 24 and dependencies installed, create a directory with `mktemp -d`. Set `OPENSPINDLE_PROBE_DIR` to its absolute path in the environment of **both** Electron and the MCP server. The directory must belong to this user with mode 0700. Example client configuration, replacing both paths locally:

```json
{
  "mcpServers": {
    "z1-review": {
      "command": "node",
      "args": ["/absolute/path/openspindle/tools/z1-simulator/scan/supervised.ts"],
      "env": { "OPENSPINDLE_PROBE_DIR": "/absolute/private/session" }
    }
  }
}
```

Open Job. Ask for `probe_status` only for a dry inspection. A missing, private-directory error or status older than 3.5 seconds gives an error. A disconnected machine gives offline. The bridge does not discover, open or authenticate the machine. A remote simulator can look like a controller. Verify the device independently. To disable, quit both processes and unset the variable. Records persist until removed locally.

## First review without motion

After a damaged probe or unexpected contact, keep the machine stopped until the cause is understood, the probe has been inspected or replaced and calibrated, and its signal and return to rest have been independently verified. An inactive input alone cannot prove a working probe. Never reset an alarm or bypass a check to obtain an offer.

1. Review one rectangular blank with a known support and clear exterior. Use its own plate with a single Outside corner and a stored firmware anchor with XY offset, without a starting height. Verify the connected profile, anchor positions, probe T9999 and measured ball diameter. Job must have fresh idle diagnostics, no warnings and no Keep tool override.
2. Inspect the displayed program, reference system and full path including the tool setter, vertical approaches, clamps, holder and cable. The geometry screen only checks modelled obstacles and distances. The native cycle can change tools, measure at the setter, take **six contacts** and replace work XYZ. It cannot pause for approval between the six contacts.
3. Given a reviewable offer, `request_corner_review` accepts its token once. Keep the returned id. Check the matching prefix in Job. The request expires after two minutes. **End the dry review here. Dismiss the request.** No approval or Run is needed. The ordinary manual controls remain independent of MCP.

## Separate operator-controlled run and results

Only after a separate physical release, a new review, local switch read and operator confirmation can the operator use Job's Run for the request. The resting signal reading expires after 30 seconds. A change to the setup or position can invalidate the request. Use the existing Stop control for an unexpected result. Never retry automatically. A missing record gives no evidence that motion did or did not happen.

Read `probe_result` with the request id. Raw points use machine millimetres. A completed, matched group of six timed contacts and a setter measurement give a ball-corrected bed XY and thickness above the configured support. Supervised results leave stock placement unchanged.

For one fixed blank, `reconstruct_stock` accepts four distinct result ids, one per corner, after four independent reviews and cycles on the same plate and connection. Preserve the setup and references throughout. The software cannot detect a shifted blank or all changes to the machine. Paired edges, setter readings and heights must agree within 0.1 mm, an illustrative consistency filter only. The temporary GLB shows twelve edges of an estimated axis-aligned envelope. It cannot certify fit, material, flatness, hidden cuts, safe paths or machining dimensions.

## Analyse an existing grid

The supervised server can also read a completed grid that the operator explicitly shares. This action neither starts a scan nor changes compensation. Four corner measurements alone cannot identify interior features. The simulator raster is never sent to hardware. A levelling cycle may change compensation and is designed for a surface. Do not use it to explore an unknown stepped bed.

In Job, a successful run with one complete grid of up to 10,000 points offers **Confirm and share grid with MCP** when the bridge is enabled. Only share if the first point is on a verified flat support and no fixture is represented in the measurements. Give the displayed run UUID to the client and ask it to call `detect_stock` with that `run`. A historical record has no guarantee that the setup is still present.

The tool accepts regular square grids with 2.5 or 5 mm spacing. It orders the measured axes, normalizes to the first sample, treats deviations within 0.05 mm of support as zero and groups similar levels within 0.05 mm. These thresholds are illustrative. Missing values, irregular axes and significant readings below the reference are rejected. XY coordinates are relative to the first point, whose machine XY is returned separately. The GLB represents sampled heights extruded down to the support. The grid path has no edge refinement or probe-radius correction. Allow for sampling, probe geometry and setup errors. A narrow slot, a tilt or touching blanks can change the number of detected regions. Use the result for visualization only.
