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
