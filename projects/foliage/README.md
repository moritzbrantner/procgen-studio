# Woodland generation and foliage inspection

The [woodland graph](../geometry/woodland.workflow.json) feeds the same
12 m terrain to two Scatter on Surface nodes. MTree supplies the upright
canopy. Our own Plant group supplies the smaller plants that follow the
surface normal. Change one scatter seed to redistribute that layer independently.
Open each node's output in the Geometry inspector. The two scatter
outputs are separate instance sets.

This scatter is a preview. Worldgen owns which plants stand where in a
streamed world, and Asset Tooling owns the tree generators: see
[the one owner per overlap](../../docs/domain/world-building.md#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks).

## Generate and inspect

Follow the [Geometry prerequisites](../geometry/README.md) for Workflow
Editor, Workflow Runner, Blender 5.3, the GPU wrapper on shared hosts and
the outside tools: MTree builds the trees. Run from the Studio checkout.

```sh
run=$(bun src/cli.mjs bake --project projects/geometry/project.mjs \
  --workflow projects/geometry/woodland.workflow.json --lods --out artifacts/woodland)
bun src/cli.mjs studio --project projects/foliage/project.mjs \
  --workflow projects/foliage/woodland.workflow.json --kits "$run" --kit lods
```

The second graph opens the source mesh levels that Asset Tooling exported
in the first run. It does not simplify the instances again. Studio LOD
exports without a physics specification show **Undeclared**.

## Review a game kit

For released vegetation, fetch the same assets Worldgen reads. These are
existing models. Changing the review graph chooses which pieces to inspect.

```sh
bash ../worldgen/apps/web-three/scripts/fetch-forest-kits.sh greyhaven-trees woodland-bushes ivy moss
bun src/cli.mjs studio --project projects/foliage/project.mjs
```

Expand the palette, add an asset and connect its output to **Compare LODs
and collision**. Connect each source once. Run the workflow, open
**Compare assets** and select a level. The inspector loads the actual glTF
or GLB, checks its triangle count, and shows reference distances from the
kit. An impostor shows the kit's fallback mesh. The live renderer selects
the directional atlas frame. **Wireframe** shows the selected render
mesh. **Collision** frames the descriptor's triangle mesh in orange against
the faded model. A piece explicitly marked `none` is walk-through. The
inspector never substitutes a bounding box.

Pass `--kits DIR` and repeat `--kit SUBDIRECTORY` to replace the default
catalog. Each directory needs a manifest and either a metre, +Y kit
descriptor with per-asset LODs and collision declarations, or a Studio
LOD descriptor. Use a matching saved graph. The viewer embeds the
selected meshes, textures, Three.js and Basis transcoder for offline
review. Keep generated pages local and follow the source asset licenses.

## Build and compare production broadleaf trees

Use the [tree workflow](trees.workflow.json) for production oak, beech,
young oak and beech, sapling, birch and alder. The default [Asset Tooling
kit](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-trees.md)
uses MTree connected forks and folded, stem-attached sprays at LOD0 and LOD1.
The generic woodland scatter example above previews placement. Its raw
MTree source does not include this production foliage treatment.

With the producer prerequisites installed and managed Blender on PATH,
run these commands from Studio. Keep the output directory between builds
to reuse unchanged work.

```sh
trees="$PWD/.producers/asset-tooling/.artifacts/trees"
(
  cd .producers/asset-tooling
  bun scripts/fetch-world-sources.ts --mtree-only
  ASSET_TOOLING_BLENDER="$PWD/scripts/blender-heavy.sh" \
    bun scripts/build-greyhaven-trees.ts --mtree --out "$trees"
)
review=$(bun src/cli.mjs bake --project projects/foliage/project.mjs \
  --workflow projects/foliage/trees.workflow.json --kits "$trees" --kit bundle \
  --baseline ../worldgen/apps/web-three/public/kits/greyhaven-trees)
echo "$review/explore.html"
```

Omit `--baseline` for a single build. Use `studio` in place of `bake` for
interactive graph editing. The loader reads the descriptor attachment from
a producer bundle directly. A baseline can be another bundle or a fetched
kit. All selected asset keys and ordered level variants must match. Both
inputs are recorded in the run receipt. Generated viewers are local.

Use **Previous build** to switch at the same camera pose and level.
Check front, side, below and detail views. Use **Bare branches** on the
two detailed levels to inspect the forks without leaf geometry. This
control requires paired `_Bark` and `_Leaves` materials. The distant shell
and impostor combine the crown and wood. Use **Collision** to inspect the
producer’s convex hull. Run the browser check below on `"$review"` to save
the workflow, views, branches, levels, wireframes and collision screenshots.

For a new variant, preserve `--mtree` when adding `--recipe path.json` to
the producer command. Adjust the recipe's growth and twig profile there.
Connect the resulting kit key to the same inspection node, save the graph,
and test a broad and a narrow crown. Keep mesh validation in the producer.

## Repeat the checks

```sh
bun test ./test/foliage.integration.mjs
review=$(bun src/cli.mjs bake --project projects/foliage/project.mjs \
  --workflow projects/foliage/undergrowth.workflow.json)
export PLAYWRIGHT_MODULE="$PWD/.producers/asset-tooling/node_modules/@playwright/test/index.mjs"
heavy --gpu bun test/foliage.browser.mjs "$review" artifacts/foliage/screenshots
```

The integration test expects the current Worldgen kit selection and local
editor and runner builds. The browser check needs Playwright Chromium.
Use the same check on any completed foliage run. It selects every level,
checks the collision state, exercises the narrow layout and saves the graph,
model, wireframe and collision screenshots. The run receipt identifies
the input manifests, descriptors, mesh hashes and output pages.
