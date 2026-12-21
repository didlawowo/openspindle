# Adaptive probing replay

From the repository root with dependencies installed, `node tools/z1-simulator/scan/report.ts > /tmp/scan.html` produces a standalone, local 3D report. Open the file in a WebGL 2 viewer. No server, machine connection, machine commands or work offset changes are involved. The report is separate from the Electron app and the network simulator.

## Reading the report

Choose a scene in **Scène**. The report opens on its last event. **Lecture** replays from the beginning, **Pause** stops playback and the slider, step buttons and event list seek through the recording. Drag to orbit, scroll to zoom, or use **Dessus** for a top view. Near vertical, only the ball is drawn so the holder cannot hide the contact. This does not change clearance checks. **Masquer le trajet** hides previous moves. The summary describes the complete recording.

- The solids are the reference scene. The planner sees only the initial hypotheses, clearance envelopes and sensor replies.
- The white ring follows the ball centre or the refused target. Yellow marks the expected surface, green marks contact estimates corrected for the ball radius, and red marks refused targets. Positions are in bed millimetres, Z up.
- Three non-collinear top readings establish a horizontal plane. Height stays relative unless the scene supplies both support and tool references. A slope outside the model stops the scan.
- **Encoche masquée** shows how three collinear touches can miss a notch. The planner samples between them and favours gaps near departures from the line. A consistent wall uses its fitted normal for radius correction. Until then the search axis is an estimate. The displayed error is the distance to the nearest reference stock face at sampled points only. Unsampled spans remain unknown even if that error rounds to zero.

## Limits

The synthetic profile has an 8 mm approach, a 250 mm per-axis segment limit, at most 48 targets and six refinements. These limits are illustrative. The clearance check encloses the swept ball, stem, body, holder and cable in conservative boxes, including on the way out. Travel bounds are for the ball centre. Reference solids are rectangular prisms optionally rotated about Z. The simulated sensor finds the first contact along each segment. A missed search, unexpected contact, alarm or inconsistent position ends the recording immediately, without a retry or automatic retreat.

The examples in `tools/z1-simulator/scan/scenes.ts` include a blocked opening, a partly hidden edge, a tilted side, a travel limit, a cable obstruction and injected faults. The local report generator can also take private scenes through `report(extra)`. For registered binary masks, `photoTarget` locates a common square inside a crop. It always returns a refusal, including when the visual margin is positive. Photo outlines, clamp heights and dark regions cannot establish clearance. No camera data ships with the examples.

## Let an MCP client probe a simulated bed

With Node 24 and `npm ci`, configure a local stdio server in the client. Replace the absolute path with your checkout. The client starts a fresh simulator process.

```json
{
  "mcpServers": {
    "openspindle-sim": {
      "command": "node",
      "args": ["/absolute/path/to/openspindle/tools/z1-simulator/scan/mcp.ts", "shifted"]
    }
  }
}
```

Try asking “Map the simulated bed. Find the stock and openings, verify one point in each region and give me the GLB and remaining uncertainties.” The operator picks the scene at process start (`pair`, `shifted`, `workshop` or `empty`). A second argument `alarm`, `missing` or `drift` injects a fault on the second search.

- `probe_status({})` returns the XY field and the remaining budget of 10,000 attempts per process.
- `probe_point({"x":48,"y":66})` checks one point in support millimetres. Height is relative to the simulated support. The raw ball centre uses the bed Z datum.
- `scan_stock({})` searches a 160 × 160 mm area on a 5 mm raster. For a smaller window try `{"left":20,"front":20,"right":110,"back":120,"pitch":2.5}`. Region limits are in bed millimetres on half-millimetre increments, with whole cells. Each scan is independent. A fault latches until the process exits, retains earlier samples and yields no model. Excluded points remain unknown.

The scan returns local paths in a new temporary directory on the MCP host. Open `stock.glb` in the OpenSpindle model library or a glTF viewer. Colours distinguish connected regions, not materials. The support-relative model contains estimated stock only. `survey.json` records attempts in order including refusals and refinements. The first rows × columns samples follow a serpentine raster. Fitted edge keys give the axis (0 for X, 1 for Y) and original grid line. A point call is separate from the saved scan.

Only the simulator sensor knows the stock. Fixtures, support, tool envelopes and travel are known. Where three transects agree, the scanner bisects a height transition, corrects the ball radius and samples shifted cells again. Four-neighbour components separate raised regions. Enclosed support regions are candidate openings. The mesh extrudes each sampled column down to the support. Partial regions can end at an exclusion or crop. Zero observed holes cannot establish continuous material.

This assumes horizontal tops, vertical axis-aligned walls taller than the ball radius and a known support. Touching stocks may merge. Narrow features, angled faces, undercuts, clamping beneath an overhang and shared grid lines with different edge offsets can invalidate the fit. Simulation has no noise or backlash. This tool uses the in-process contact simulator, separate from the TCP simulator and Electron. There is no physical motion interface. Searching down to a simulated support is **not** a procedure for the Z1.

Run `node --test tools/z1-simulator/scan/session.test.ts` for reconstruction, cropped and empty beds, exclusions and latched faults.

## Several blanks and different pocket depths

Use `node tools/z1-simulator/scan/mcp.ts workshop` and call `scan_stock({})`. Each entry in `cavities` carries a `stockId` matching an estimated stock, a bounding box from floor to rim and a depth. The example contains two through openings and one 5 mm deep blind pocket with 4 mm of material left. The net sampled volume is 69,200 mm³. Neither the number of stocks nor their dimensions are supplied to the reconstruction. A candidate floor must span at least two samples, be enclosed even diagonally, and have a level rim belonging to a single stock. Mixed rims, edges of the scan, isolated dips and unknown neighbours cannot establish a cavity. A missed feature can still affect the displayed mesh.

Run `node --test tools/z1-simulator/scan/*.test.ts` with Node 24. A separate firmware test sends moves directly to an in-process SimulatedZ1 with a synthetic trigger surface and an accelerated clock. It verifies 273 PRB replies and translates those readings into grid report lines for the Makera parser. This tests the movement queue and analysis separately from a native levelling cycle. It uses no sockets or machine connection. See [operator-shared grids](supervised-probing.md#analyse-an-existing-grid) for the read-only MCP route.

## Camera-guided sparse replay

Start the simulator MCP with `node tools/z1-simulator/scan/mcp.ts workshop` and call `explore_capture` with `{}` in a fresh session. The bundled observation is generated by the three-view camera test. It contains projected boxes and calibration, with no nominal stock dimensions or heights. The contact simulator has independent geometry. An optional `discovery` must correspond to the same virtual scene. Never use a physical capture against a simulated bed to infer actual heights.

The planner compares projected edges over a synthetic 0–10 mm height interval. It looks for two top samples per object separated by at least 12 mm, with more than 5 mm of projected clearance. A clipped or crowded object is skipped. Unknown obstacles block the entire vertical column in the simulated profile, including transfers of the holder and cable. The virtual bench also checks actual contacts with its hidden solids. Inconsistent top readings over 0.05 mm, contact faults and unexpected heights stop the session. A second pass uses measured top height to correct perspective and test the centres of sufficiently large interior regions.

The workshop replay returns `partial`. Six contacts resolve the 6 mm frame with a through opening and the 9 mm blank with a 5 mm pocket. The narrow third frame has insufficient space for two top samples. Its ID is absent from `modeled`. The output GLB uses projected rectangles and 1 mm display cells. One interior return cannot prove a continuous opening, exact walls or a flat floor. Unknown interiors omit that blank from the GLB. This sparse preview is for visualization only. Use a separate simulator session for comparison with the dense raster.
