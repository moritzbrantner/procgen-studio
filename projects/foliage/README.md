# Woodland generation and foliage inspection

The [woodland graph](../geometry/woodland.workflow.json) feeds the same
12 m terrain to two Scatter on Surface nodes. MTree supplies the upright
canopy. Infinigen supplies the smaller plants that follow the surface
normal. Change one scatter seed to redistribute that layer independently.
Open each node's output in the Geometry inspector. The two scatter
outputs are separate instance sets.

## Generate and inspect

Follow the [Geometry prerequisites](../geometry/README.md) for Workflow
Editor, Workflow Runner, Blender 5.3, the GPU wrapper on shared hosts and
the Infinigen Python environment. Run from the Studio checkout.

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

## Compare production trees

Use the [tree workflow](trees.workflow.json) for the MTree oak, beech,
sapling, birch and alder. Build the [production kit](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-trees.md)
or fetch the rolling Greyhaven trees kit. To inspect a local build directly,
place its descriptor beside the bundle manifest and use the same viewer.

```sh
trees=../asset-tooling/.artifacts/trees
cp "$trees/descriptor.json" "$trees/bundle/"
bun src/cli.mjs studio --project projects/foliage/project.mjs \
  --workflow projects/foliage/trees.workflow.json --kits "$trees" --kit bundle
```

The key line reports the producing generator when declared. Collision mode
shows the vertex count, face count and whether the producer declares a
convex hull. Connect another kit individual to the same inspection node to
compare it. The browser check also captures each level for generated trees.

## Repeat the checks

```sh
bun test ./test/foliage.integration.mjs
review=$(bun src/cli.mjs bake --project projects/foliage/project.mjs \
  --workflow projects/foliage/undergrowth.workflow.json)
export PLAYWRIGHT_MODULE="$PWD/../asset-tooling/node_modules/@playwright/test/index.mjs"
heavy --gpu bun test/foliage.browser.mjs "$review" artifacts/foliage/screenshots
```

The integration test expects the current Worldgen kit selection and local
editor and runner builds. The browser check needs Playwright Chromium.
Use the same check on any completed foliage run. It selects every level,
checks the collision state, exercises the narrow layout and saves the graph,
model, wireframe and collision screenshots. The run receipt identifies
the input manifests, descriptors, mesh hashes and output pages.
