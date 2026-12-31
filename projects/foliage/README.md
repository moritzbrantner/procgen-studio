# Woodland generation and foliage inspection

The [woodland graph](../geometry/woodland.workflow.json) feeds the same
12 m terrain to two Scatter on Surface nodes. Our own Tree group supplies the
upright canopy as wood and leaves: **Tree trunks** scatters the wood, and
**Dress Leaves** puts sprigs of hornbeam on the leaves' plain cards, and
**Tree crowns** (Instance on Points) puts them on the same points, so
changing the trunks' seed moves whole trees. For oak set **Leaf** to 1. Our own Plant group supplies the
smaller plants that follow the surface normal. Change one scatter seed to
redistribute that layer independently. Open each node's output in the Geometry
inspector. Trunks, crowns and plants are separate instance sets.

This scatter is a preview. Worldgen owns which plants stand where in a
streamed world, and Asset Tooling owns the tree generators: see
[the one owner per overlap](../../docs/domain/world-building.md#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks).

## Generate and inspect

Follow the [Geometry prerequisites](../geometry/README.md) for Workflow
Editor, Workflow Runner, Blender 5.3 and the GPU wrapper on shared hosts. The
graph needs no outside tools. Run from the Studio checkout.

```sh
run=$(bun src/cli.ts bake --project projects/geometry/project.ts \
  --workflow projects/geometry/woodland.workflow.json --lods --out artifacts/woodland)
bun src/cli.ts studio --project projects/foliage/project.ts \
  --workflow projects/foliage/woodland.workflow.json --kits "$run" --kit lods
```

The second graph opens the source mesh levels that Asset Tooling exported
in the first run, the tree's wood and leaves as two pieces that switch at the
same distances. It does not simplify the instances again. Studio LOD
exports without a physics specification show **Undeclared**.

## Review a game kit

For released vegetation, fetch the same assets Worldgen reads. These are
existing models. Changing the review graph chooses which pieces to inspect.

```sh
bash ../worldgen/apps/web-three/scripts/fetch-forest-kits.sh greyhaven-trees woodland-bushes ivy moss
bun src/cli.ts studio --project projects/foliage/project.ts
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
The generic woodland scatter example above previews placement. Its Tree
does not include this production foliage treatment.

With the producer prerequisites installed and managed Blender on PATH,
run these commands from Studio. Keep the output directory between builds
to reuse unchanged work.

```sh
trees="$PWD/.producers/asset-tooling/.artifacts/trees"
(
  cd .producers/asset-tooling
  bun scripts/fetch-world-sources.ts --mtree-only
  ASSET_TOOLING_BLENDER="$PWD/scripts/blender-heavy.sh" \
    bun scripts/build-greyhaven-trees.ts --out "$trees"
)
review=$(bun src/cli.ts bake --project projects/foliage/project.ts \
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

For a new variant, add `--recipe path.json` to the producer command. The
build grows every tree with MTree, a recipe of your own included, and has
no flag for it. Adjust the recipe's growth and twig profile there.
Connect the resulting kit key to the same inspection node, save the graph,
and test a broad and a narrow crown. Keep mesh validation in the producer.

## Repeat the checks

```sh
bun test ./test/foliage.integration.ts
review=$(bun src/cli.ts bake --project projects/foliage/project.ts \
  --workflow projects/foliage/undergrowth.workflow.json)
export PLAYWRIGHT_MODULE="$PWD/.producers/asset-tooling/node_modules/@playwright/test/index.mjs"
heavy --gpu bun test/foliage.browser.ts "$review" artifacts/foliage/screenshots
```

The integration test expects the current Worldgen kit selection and local
editor and runner builds. The browser check needs Playwright Chromium.
Use the same check on any completed foliage run. It selects every level,
checks the collision state, exercises the narrow layout and saves the graph,
model, wireframe and collision screenshots. The run receipt identifies
the input manifests, descriptors, mesh hashes and output pages.

## Build editable shoreline studies

Use a [collection placement library](../geometry/steampunk/README.md#use-existing-releases-in-blender), the verified Blender collections and the shared Geometry Nodes helpers from Asset Tooling.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/plant-habitat.py -- "$GEOMETRY_ASSET_TOOLING" /path/to/Placement.blend /path/to/blender projects/foliage/habitats.json /path/to/new-banks
```

[Habitat presets](habitats.json) cover marsh plants and an alder stand. Select the habitat object for the **Plant a bank** modifier. Open **Shoreline habitat** to inspect the face filters, then **Place a collection** for the scatter. The bank is a bounded example surface. To replace it, provide point attributes named `sunlight` and `moisture` in 0–1 and `water_distance` in metres. The example uses a fixed shoreline, a synthetic sunlight field and local elevation. Update those attributes when editing the watercourse.

Select the growth empty for maturity, root embed depth, autumn, damage and wind strength. Each prototype uses **Plant development** with separate scale and root flare, seasonal shedding and wind nodes. Change frames to see movement. The alder variants preserve their authored wind attributes. The reeds use relative blade height. **Reduced** chooses lower geometry. **Impostors** uses the authored cards when available, otherwise the lower geometry. Damage affects plant geometry, while the distant tree cards keep their authored outlines.

To add a habitat, select a release and named collections with a shared set of levels and compatible materials. The build reopens each file and checks that every habitat constraint can exclude the patch, each growth input changes the result, changing the seed redistributes plants and changing detail preserves positions. These controls operate on released species. Use the production broadleaf workflow above to grow a new tree.
