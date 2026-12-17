# Visual inspection

Run `bun install --frozen-lockfile` in Studio. Collect two independent reference
captures and a candidate with the same renderer, world, camera, quality and
lighting. Change just the thing being evaluated. Use the actual capture
outputs. A timing report without its images cannot establish visual quality.

## Native river and forest

Use [Worldgen's acceptance route](https://github.com/moritzbrantner/worldgen/blob/main/docs/scene-acceptance.md)
and fetch the kits first. From Studio, in Bash, run

```bash
root="$PWD/artifacts/inspection"
mkdir -p "$root"
capture() (
  cd ../worldgen || exit 1
  cargo build --release -p worldgen-wgpu-viewer || exit 1
  heavy --gpu target/release/worldgen-wgpu-viewer --route "$root/$1" \
    --workers 4 --size 1920x1080 --river --quality high --seed "green hills" \
    --grass medium --grass-source field --capture --view 46.5,-7.9,255,-23 "${@:2}"
)
capture reference
capture repeat
capture removed --no-forest
bun run inspect-world "$root/reference" "$root/removed" "$root/forest" --repeat "$root/repeat" --strict
```

This deliberate negative control should exit 1 and leave a complete review.
For a real candidate, rebuild with the intended change, call `capture candidate`
and substitute that directory for `removed`. Use a fresh directory per run.
Save the build revision and kit digests alongside native captures. Their
route reports do not identify the checkout. The native reader expects
the ordinary 1,800-frame river route with 60 lossless samples, its named
stills and the 900-frame H.264 movie. Capture waits for streaming to settle.
Use the separate [benchmarks](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md)
to diagnose runtime stalls and missing chunks.

Repeat with other `--view` arguments on all three runs. Try
`430,-196,-98,-10` for the terrain boundary, `203.5,120,180,-41` for
a shoreline and `-100,-80,180,-14` for the forest floor. When ground height
or a generated camera changes, native poses may differ. Re-establish the
camera before comparing. Keep the two original captures for manual review.

## Browser benchmarks

Run the [Worldgen benchmark](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md)
on the reference and candidate. Keep the benchmark directory layout intact.
Use the two reference rounds to estimate normal motion. From Studio run

```bash
for lane in webgpu webgl2; do
  bun run inspect-world "$before/1/$lane/$lane" "$after/1/$lane/$lane" \
    "artifacts/review-$lane" --repeat "$before/2/$lane/$lane"
done
```

Here `before` and `after` are the two absolute route output directories.
Rebuild both sides with the same capture clock. Studio pairs older wall-clock
captures with each other, and time-pinned stills with the same scene time.
Camera and capture settings includes WebGPU `grassRoots` when the benchmark
recorded them. Compare fingerprints only on matched devices and settings.
These include occluded roots and exclude the frustum edges. Inspect the
pixels too.

Worldgen #247 moved the `house` camera to a clear angle on the same building.
Capture a **fresh pair of references** before pixel or performance comparisons.
The browser reports now record each still’s world-space `cameraPose` as x, y,
z, yaw and pitch. Studio checks the pose as well as scene time and rejects
mixing old and new captures. Two legacy reports can still be paired by
name or frame. Confirm those older views by eye. Browser benchmarks supply
stills only.

For another layout, append `?seed=other` to the browser collector’s preview
URL and use `--seed other` for the native river route. Keep the forest enabled.
Check the roof edge, both ends of the wall and the stone base against the
ground. An unavailable camera is a failed capture, never a substitute subject.

## Read the result

Open the new directory's `index.html` locally. Keep the directory together
when sharing. It contains both originals, masks and a machine-readable
`report.json`. Use the view hash to return to a specific shot.

- Drag the split or use keys 1–4 for split, before, after and differences.
  Click to magnify. Inspect peak jumps to the highest excess patch. Pink
  shows raw differences, including ordinary motion.
- Use the arrow keys to step between views. Filter to flight samples to
  step by half a second. Open Compare flight motion for synchronized
  single-frame inspection in an H.264-capable browser. Check both flight
  videos at normal speed for distracting pops.
- Record a decision and a note per view. Export notes to keep the decisions,
  image hashes and cameras with the review. Local browser storage is a
  convenience and may be unavailable for local files. Studio does not
  publish findings or approve assets.
- Check trunk bases from below and uphill, wall corners, the waterline and
  slope silhouettes. Inspect both directions of an LOD switch. Follow the
  [field guide](domain/world-building.md) for winding and geometry checks.
  A screenshot cannot certify face orientation, contact or downhill flow.

[Pixelmatch](https://github.com/mapbox/pixelmatch) compares decoded PNGs
at threshold 0.1 with antialias detection. The report flags at least one
percentage point of excess change across the full image or fifteen points
in a 64 × 64 patch. Edge patches shift inward. With `--repeat`, subtract
the reference-to-repeat change fraction separately for the frame and each
patch. Comparable motion can still hide a defect or cause a false alarm.
These are initial triage thresholds. Review unchanged frames too, since a
persistent defect in both builds produces no difference.

Exit 0 means the report was built. With `--strict`, flagged reports exit 1.
Invalid inputs exit 2. Run `bun test test/inspection.test.ts` for CPU controls.
With Playwright installed, run `heavy --gpu bun test/inspection.browser.mjs
artifacts/inspection/forest` on the negative control. Set `PLAYWRIGHT_MODULE`
to an absolute Playwright entry point when using a sibling installation.

## Other asset workflows

A producer can supply `inspection.json` with a matching PNG per shot in
each input directory. Use stable IDs and include all framing parameters
in the camera value. For example, a foliage workflow can provide
`trunk.png` and `hull.png` alongside this manifest.

```json
{
  "identity": {"lane":"blender","seed":"beech-17","size":[1920,1080]},
  "context": {"build":"reference","light":"overcast"},
  "shots":[
    {"id":"trunk","camera":[2,0,1.2,45]},
    {"id":"hull","camera":[4,0,2,45]}
  ]
}
```

Keep repeat context identical to the reference. Candidate context is shown
for review. A new producer needs no separate viewer, diff logic or gate.

## Verification

The flight smoke test needs H.264 playback. Use `PLAYWRIGHT_CHANNEL=chrome`
with a local Chrome install if the bundled browser has no decoder.
For browser results, compare the second candidate round too. Check whether
the flagged region recurs in the same location before diagnosing a regression.
