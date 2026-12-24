# Supervised Z1 probe requests

OpenSpindle owns the controller connection. A local MCP client can request a bed photo, propose a camera-checked four-corner survey or request review of the single Outside corner displayed in Job. It can read back the contacts and reconstruct an estimated envelope. It cannot provide a program, start or stop the machine, acknowledge a fault, change a setting or request another point. The [simulator](scan-replay.md) has a separate server. Its raster and free point tools are unavailable here.

## Local setup

Use one trusted POSIX account, one OpenSpindle window and one client on the same host. Use a fresh private directory per session. Processes running as that account can read or forge records. Keep the directory out of shared, synced or network storage. The bridge is off by default.

From this checkout with Node 24 and dependencies installed, create a directory with `mktemp -d`. Set `OPENSPINDLE_PROBE_DIR` to its absolute path in the environment of **both** Electron and the MCP server. The directory must belong to this user with mode 0700. Example client configuration, replacing both paths locally:

```json
{
  "mcpServers": {
    "z1-review": {
      "command": "node",
      "args": [
        "/absolute/path/openspindle/tools/z1-simulator/scan/supervised.ts"
      ],
      "env": { "OPENSPINDLE_PROBE_DIR": "/absolute/private/session" }
    }
  }
}
```

Open Job. Ask for `probe_status` only for a dry inspection. A missing, private-directory error or status older than 3.5 seconds gives an error. A disconnected machine gives offline. The bridge does not discover, open or authenticate the machine. A remote simulator can look like a controller. Verify the device independently. To disable, quit both processes and unset the variable. Records persist until removed locally.

## First review without motion

After a damaged probe or unexpected contact, keep the machine stopped until the cause is understood, the probe has been inspected or replaced and calibrated, and its signal and return to rest have been independently verified. An inactive input alone cannot prove a working probe. Never reset an alarm or bypass a check to obtain an offer.

1. Review one rectangular blank with a known support and clear exterior. Use its own plate with a single Outside corner and a stored firmware anchor with XY offset, without a starting height. Verify the connected profile, anchor positions, probe T9999 and measured ball diameter. Job must have fresh idle diagnostics, no warnings and no Keep tool override.
2. Inspect the displayed program, reference system and full path including the tool setter, vertical approaches, clamps, holder and cable. The geometry screen is the checklist's [Probe clear](3d-probing.md#probe-reach), of which even a warning refuses the review: it only checks modelled obstacles and distances. The native cycle can change tools, measure at the setter, take **six contacts** and replace work XYZ. It cannot pause for approval between the six contacts.
3. Given a reviewable offer, `request_corner_review` accepts its token once. Keep the returned id. Check the matching prefix in Job. The request expires after two minutes. **End the dry review here. Dismiss the request.** No approval or Run is needed. The ordinary manual controls remain independent of MCP.

## Separate operator-controlled run and results

Only after a separate physical release, a new review, local switch read and operator confirmation can the operator use Job's Run for the request. The resting signal reading expires after 30 seconds. A change to the setup or position can invalidate the request. Use the existing Stop control for an unexpected result. Never retry automatically. A missing record gives no evidence that motion did or did not happen.

Read `probe_result` with the request id. Raw points use machine millimetres. A completed, matched group of six timed contacts and a setter measurement give a ball-corrected bed XY and thickness above the configured support. Supervised results leave stock placement unchanged.

For one fixed blank, `reconstruct_stock` accepts four distinct result ids, one per corner, after four independent reviews and cycles on the same plate and connection. Preserve the setup and references throughout. The software cannot detect a shifted blank or all changes to the machine. Paired edges, setter readings and heights must agree within 0.1 mm, an illustrative consistency filter only. The temporary GLB shows twelve edges of an estimated axis-aligned envelope. It cannot certify fit, material, flatness, hidden cuts, safe paths or machining dimensions.

## Explore without nominal stock

Select a Z1 plate with current firmware anchors in Job. The normal connected, idle and probe checks still apply. No stock or corner operation is required for discovery. With the bridge enabled, read `probe_status`. A blocked probing offer can carry a separate `photoToken` for `request_bed_photo`. When a normal offer is present use its token instead. Photography moves the machine. Verify the entire park and bed travel locally before starting. Never proceed after a probe incident until resolved.

After capture, call `explore_bed` with no arguments within two minutes of capture start. Candidate IDs belong to this picture. The XY boxes are projected onto the bed plane. Height and parallax can shift them substantially. Interior islands of at least 16 mm² with a channel contrast above 48 against the median can be openings, markings, shadows or reflections. Uniform pockets may be invisible. A clipped candidate has no interior assessment. Obstacle boxes include recognized fixtures and possible clamps. Empty lists never establish clearance. No camera candidate authorizes a probing move.

When an independently verified Job is started with fresh observations, its session retains them for optional sharing with a completed grid. `detect_stock` then returns `photoMatches` alongside the measured estimates. This assumes the support is the bed plane. The matching step projects each box to the measured rim height using the camera pose, then compares it to samples in the firmware anchor frame. It requires unique overlapping boxes with each edge within one grid pitch plus 4 mm. Partial, obstructed or ambiguous blanks remain unmatched. A null opening has no matched depth. The GLB is built from measurements alone. A picture cannot create contacts, and discovery does not generate an exploratory hardware program.

## Analyse an existing grid

The supervised server can also read a completed grid that the operator explicitly shares. This action neither starts a scan nor changes compensation. Four corner measurements alone cannot identify interior features. The simulator raster is never sent to hardware. A levelling cycle may change compensation and is designed for a surface. Do not use it to explore an unknown stepped bed.

In Job, a successful run with one complete grid of up to 10,000 points offers **Confirm and share grid with MCP** when the bridge is enabled. Only share if the first point is on a verified flat support and no fixture is represented in the measurements. Give the displayed run UUID to the client and ask it to call `detect_stock` with that `run`. A historical record has no guarantee that the setup is still present.

The tool accepts regular square grids with 2.5 or 5 mm spacing. It orders the measured axes, normalizes to the first sample, treats deviations within 0.05 mm of support as zero and groups similar levels within 0.05 mm. These thresholds are illustrative. Missing values, irregular axes and significant readings below the reference are rejected. XY coordinates are relative to the first point, whose machine XY is returned separately. The GLB represents sampled heights extruded down to the support. The grid path has no edge refinement or probe-radius correction. Allow for sampling, probe geometry and setup errors. A narrow slot, a tilt or touching blanks can change the number of detected regions. Use the result for visualization only.

## Camera-assisted acquisition

The supervised server has two separate local starts. Taking photos moves the machine. Reviewing a request never starts it. Keep the machine stopped after an incident until the cause and probe condition are resolved. Begin with the simulator. The same bridge can review a local simulator camera batch. The status identifies it with `simulator: true`, and the receipt and GLB identify simulated data.

1. In Job, select a single anchored Outside corner as the template for one known, axis-aligned rectangular blank. The stock position, approximate dimensions, support height, fixtures, probe and anchor configuration must already be correct. The template must pass the single-corner checks. The bridge never accepts coordinates or NC from the client.
2. Read `probe_status`. When `photoAvailable` and an offer are present, `request_bed_photo` takes the offer token. Verify the cable, probe, prior faults and the entire parking and Y travel before any local approval. The camera sequence parks and photographs the bed at the kit's stops. Its local stop cancels subsequent moves. A new capture invalidates old evidence. The ordinary Prepare photo can also supply the views.
3. Read the updated status. A `camera` offer includes the capture time, counts of stock candidates and obstacle detections, and four proposed cycles. The photo must belong to this connection and be less than two minutes old from capture start. Missing views, insufficient field coverage, ambiguous correspondence and nearby obstacles with uncertain height veto the batch. If there is no camera offer, stop and inspect the setup. Never switch to a single-corner request to bypass a veto.
4. Bind the independent measurements taken before photography to the new offer as described below. `request_camera_survey` requires the same calibration as `scan_bed`. Job now previews the entire temporary program in the order front left, front right, back right, back left. It leaves the project operations unchanged. Review all four approaches and tool setter paths, independently verify probe operation, read the resting signal, confirm and use the local Run only if cleared. The controller performs four native cycles with **24 contacts and four work XYZ resets**. Tool changes may prompt the operator. Stop remains available. No intermediate model command is needed. A Run retires the photo.
5. Give the survey request id to `probe_result`. The `contour` array contains four groups of six raw contacts and their derived measurements when available. `reconstruct_stock` accepts this one id in its `ids` array. The same consistency filters apply as for separate corners. A missing group, incompatible tool setter measurement, lost connection or failed run prevents reconstruction. Do not retry automatically.

The bridge also shares projected boxes and calibration geometry when discovery is available. It does not expose image pixels. The camera matches approximate projected footprints using nominal stock height, a 4 mm edge discrepancy limit and 2° alignment limit. Every start is derived from the first firmware anchor and the configured stock, inset by half the template search distance. Observed objects, possible clamp footprints and known neighbouring stock or fixtures are checked against an expanded footprint. These software filters are not a physical clearance guarantee. The camera can miss thin objects, cutouts, occlusions and reflective or low-contrast obstacles. Verify the entire machine travel independently, including cable and holder. Four corners do not measure concavities, prove continuous edges or locate internal openings.

The offline camera test uses three projected simulator views and replays the compiled starts through the simulator's tool change and outside-corner scripts. The contact geometry is independent of nominal dimensions. Run `npm test -- src/features/bed-photo --maxWorkers=1`. No connection, physical motion or remote model is required.

## Preview candidate points

After a fresh observation, `preview_exploration` takes no arguments. It reports hypothetical first surface points or a rejection reason per candidate, using the [simulator assumptions](scan-replay.md#camera-guided-sparse-replay). When opposite edges show consistent parallax, the optional `opticalZ` interval narrows the virtual search. This interval is an image estimate with no metrological guarantee. The output is read-only and has no path to Job execution. No dimensions are requested. The actual probe, stock height, fixtures, registration and machine travel remain unverified. Never copy these positions into a controller program. Only the simulator server exposes `explore_capture`.

## One MCP call with local calibration

Use `scan_bed({})` on the supervised server with the rectangular Outside corner setup above. Remain at the machine. The operator owns both starts. The model cannot submit a calibration, choose coordinates or approve motion.

Before the capture, with Job reviewable and the same private environment, bind independently measured references using `node tools/z1-simulator/scan/bind-calibration.ts /absolute/path/measurements.json`. This utility only writes the local profile for the current offer. Keep the original file outside the MCP client's reach. Supply a JSON object with these fields.

- `source` is `controller` or `simulator`. Set `checkedAt` to the actual measurement time in Unix milliseconds. References expire after 30 minutes. Recalibrate after any change of setup, orientation, camera, tool or incident.
- `probeInspected` and `signalTransitionChecked` must both be true following the independent checks above. Record `orientation` in degrees from 0 inclusive to 360 exclusive. Verify it manually against the displayed value. There is no orientation sensor check.
- `ring` is the reference bore diameter in mm. Supply 3 to 10 `spans` pairs [X, Y] of measured ball-centre travel between opposite internal touches in mm. The mean diameter per axis is the bore minus the span. Spread above 0.05 mm or deviation from nominal above 0.1 mm blocks the request. Corrections affect reported XY only.
- `marks` contains five objects with `image` and `bed` pairs [X, Y] in bed mm after optical rectification. Use four surrounding marks in separate quadrants and an independent centre check. Each outer mark must be at least 20 mm away on each axis from the centre. Cover all approach points. The translation and maximum residual bound camera disagreement. Residual above 0.5 mm, total above 1 mm or combined edge disagreement above 4 mm per axis blocks the scan. These are rejection thresholds, not accuracy guarantees. No movement coordinates are corrected.

If a fresh capture is missing, approve photography in Job after checking its travel. The service waits up to two minutes for the matching capture. An existing fresh capture requires measurements made before that capture and bound to the current offer. Check the four approaches, read the resting switch, confirm locally and press Run. A changed or expired calibration invalidates the review. The native cycle takes 24 contacts and resets work XYZ four times. Only a completed consistent receipt produces a temporary wireframe GLB. Unknown stock, multiple blanks, openings and obstacles are excluded from this physical cycle.

`waitSeconds` sets the total wait (default 300, maximum 600). Zero skips requesting a missing photo and can still post a review for an existing capture. On `no_receipt`, inspect Job and pass the returned `id` to `scan_bed` for read-only retrieval. An explicit MCP cancellation withdraws a pending photo or contour review. Local start and cancellation compete for a single decision per request. A read-only resume cannot withdraw an earlier request. A timeout or client disconnect does not cancel Job. Once the operator claims a start, MCP cannot stop it. Never resubmit or fall back to another cycle automatically.

On the separate workshop simulator server, the same empty call explores three virtual blanks and their openings without a physical connection.
