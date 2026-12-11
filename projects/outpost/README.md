# Outpost house workflow

The bundled graph builds a Greyhaven timber longhouse from Asset Tooling’s Outpost modules. It starts with slate, a covered side porch, a recessed entrance and a plank floor. The model comes with the producer’s floor plan, the source request and the editable workflow.

![Slate longhouse with a covered side porch and shingled gable house, both exported from the workflow](review/houses.jpg)

## Build and inspect

Install the Studio dependencies with `bun install --frozen-lockfile`. Build the sibling Workflow Editor (including its example stylesheet) and Workflow Runner. Use an Asset Tooling checkout with the Outpost `plan` and `model` commands, its Git LFS assets and its pinned Blender toolchain. The local host uses `flock` to coordinate concurrent builds in the same producer workspace. [Outpost house recipe and toolchain](https://github.com/moritzbrantner/asset-tooling/blob/agent/published-scene-composition/docs/outpost-house-recipe.md)

From the Studio checkout, run:

```sh
ASSET_TOOLING_BLENDER=/path/to/blender bun src/cli.mjs studio \
  --project projects/outpost/project.mjs --asset-tooling ../asset-tooling \
  --out ../artifacts/outpost --port 4784
```

Open the printed address. Select **Plan an Outpost house** to choose a family, entrance and floor. Connect **Roof material**, **Side attachment** and **Layout seed** to override those settings. To recolor the painted wood, add **Plank paint** from the node palette, choose a hex color and connect it to the house. Disconnect a design input to inherit the producer’s value for that family. The planner checks the combined request.

**Run workflow** assembles the model. In **Inspect house**, drag to orbit, zoom to inspect the joints, hide the roof to inspect the floor and use **Floor plan** to compare the enclosure and porch footprint. **Download GLB** saves the full textured model. **Download house project** includes both interactive pages, the GLB, the plan, the source request, the workflow and the run receipt. Extract the ZIP and open `explore.html` in a WebGL 2 browser. `workflow.html` lets you edit and save a project offline.

## Replay

For a headless replay, pass the saved workflow to the same adapter:

```sh
ASSET_TOOLING_BLENDER=/path/to/blender bun src/cli.mjs bake \
  --project projects/outpost/project.mjs --workflow /path/to/workflow.json \
  --asset-tooling ../asset-tooling --out ../artifacts/outpost
```

The stable output directory preserves the producer’s component cache between builds. The receipt records the model SHA-256, stored mesh triangle count, materials and executed or reused stages. Repeated instances of a mesh can draw more triangles than the stored count.

Open [the painted gable house workflow](painted-gable.workflow.json) for the second house pictured above. It switches the family and roof, removes the porch and wires a blue-grey plank color into the house.

For a quick plan without Blender, run the same command with `--workflow projects/outpost/plan.workflow.json`. Saved two-node house-to-plan projects also open in the current Studio.

To run the producer integration tests, set `OUTPOST_ASSET_TOOLING` to its absolute checkout path and run `bun test projects/outpost/project.test.mjs`. With the variable set, a missing planner or Workflow Editor or Runner build fails the file instead of skipping. The plan tests replay one saved plan-only house under two run IDs and require the same recipe and plan. They also plan the long house with layout seeds 0, 7, 8 and 2147483647. Each plan must keep three back windows, and the plans must show at least two window arrangements. All other walls, the entrance, the footprint and the chimney must stay the same. A third test plans a flush, earth-floored, shingled long house without a porch at seed 7. It then changes one design setting at a time: a recessed entry, a plank floor, a slate roof, a side porch and the gable-house family. Each change must reach the request alone and have its documented plan effect. For example, the recessed entry must add the 1 m inset threshold and remove 2 m² of enclosure. The test also checks that the unchanged baseline fails each effect check. Another test bakes a recessed, plank-floored long house without a porch at seed 7. It passes that run's `plan.json` to Asset Tooling's own GEOS check, `scripts/verify-outpost-house-enclosures.py --plan`, which needs uv to provide Python and Shapely (set `OUTPOST_UV` to use another uv). The check must find one closed room of 58 m² with the door bay 5 m from the left, and floor tiles that cover it exactly once. The test also breaks scratch copies of the plan: it removes a wall, omits a floor tile, duplicates a floor tile, moves the doorway or shifts the declared recess. Each copy must fail the matching geometry check. A further test runs `bun src/cli.mjs bake` as a subprocess on the plan-only graph. Seed 0 must publish a plan, recipe and receipt. Layout seeds -1, 0.5 and 2147483648 must each exit 1 with `Layout seed must be an integer from 0 to 2147483647` before the planner runs, and leave the output directory byte-identical. Seed 2147483647, the producer's maximum, must publish a run. Set `OUTPOST_MODEL_TEST=1` and `ASSET_TOOLING_BLENDER` to also test the complete model, offline packaging and component reuse on replay.
