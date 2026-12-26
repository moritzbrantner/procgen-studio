# Game parts

The seven editable Geometry workflows share five Blender groups. Each graph makes several independently reusable assemblies. For example, take the ladder and its brackets from Access on the tower, or use the drum's Vessel without its closure. Cut Stock and Turned Stock take local dimensions, taper, orientation and finish. Repeat Part makes a row at a fixed pitch. Fit Parts joins up to twelve pieces. Part Bounds follows the input in assembly space.

| Graph | Display triangles | Collision | Hit | Hurt |
| --- | ---: | --- | --- | --- |
| [Crusader](crusader.workflow.json) | 248 | Guard | Blade through point | |
| [Dustline](dustline.workflow.json) | 336 | Vessel with rims | | Drum shell |
| [Household](household.workflow.json) | 204 | Full bookcase | | |
| [Race Master](race-master.workflow.json) | 180 | Barricade sign | | |
| [Railhead](railhead.workflow.json) | 504 | Tower pier | | |
| [Shade](shade.workflow.json) | 340 | Reflector | | |
| [Siege](siege.workflow.json) | 472 | Banded trunk | Iron nose | Timber shaft |

## Open and build

Use the sibling Asset Tooling checkout with the stock family, the normal Studio producer setup for the editor and runner, and Blender 5.3.0. The producer pin alone predates this family. From ProcGen Studio, set ASSET_TOOLING_BLENDER to the executable and run the following.

```sh
export GEOMETRY_ASSET_TOOLING="$(realpath ../asset-tooling)"
parts=projects/geometry/game-parts
bun src/cli.mjs studio --project projects/geometry/project.mjs --workflow "$parts/railhead.workflow.json" --out ../cache
```

Select Display for the whole model. Studio shows the base finishes. The export adds tileable 128 px colour and tangent-space normal maps, with MikkTSpace tangents. Use the same command below for a new graph with a different name. The list files are optional authoring inputs to scripts/new-graph.mjs. Regenerating a workflow from its list overwrites edits made in Studio.

```sh
for graph in "$parts"/*.workflow.json; do
  game=$(basename "$graph" .workflow.json)
  run=$(bun src/cli.mjs bake --project projects/geometry/project.mjs --workflow "$graph" --out ../cache) || exit 1
  bun ../asset-tooling/scripts/finish-stock.ts "$run" "../models/$game" || exit 1
done
"$ASSET_TOOLING_BLENDER" -b --python-exit-code 1 -P scripts/stock-blend.py -- ../asset-tooling ../models ../GameParts.blend
bun test ./test/game-parts.integration.mjs
```

In Blender select a display object and open Geometry Nodes. The other objects in its collection are hidden wireframes. Toggle their eye icons to inspect them. They read the same tree. Object locations only space the models for inspection. Use Material Preview to see the packed maps. Studio files remain the rebuild source. Blender edits stay in the blend.

## Extend and verify

Duplicate a graph, give it a new document ID and name, and keep the output node IDs `display`, `collision` and optionally `hit` and `hurt`. The Blender adapter accepts the stock groups and their direct settings. The GLBs are local to the same pivot, in metres with glTF Y up. Parts.json records the bounds of each output. Only display.glb is visible. Each proposed gameplay box is a separate 12-triangle mesh. Hit marks an active striking surface and hurt a target. Activation, damage, sweeps and world placement remain game decisions.

These are local alternatives for repeated use. The arming sword follows Crusader's 0.86 m reach and the ram faces glTF +Z. The bookcase fits Household's 1 × 0.5 × 1.9 m space. AABB proxies intentionally omit small details and can include empty corners. The reflector has no runtime light. No game downloads, simulation rules or releases change here.
