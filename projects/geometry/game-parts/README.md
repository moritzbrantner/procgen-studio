# Game parts

The 21 editable Geometry workflows share seven Blender groups. Each graph makes several independently reusable assemblies. For example, take the ladder and its brackets from Access on the tower, or use the drum's Vessel without its closure. Cut Stock and Turned Stock take local dimensions, taper, orientation and finish. Repeat Part makes a row at a fixed pitch. Fit Parts joins up to twelve pieces. Part Bounds follows the input in assembly space.

| Graph | Display triangles | Collision | Hit | Hurt |
| --- | ---: | --- | --- | --- |
| [Crusader](crusader.workflow.json) | 248 | Guard | Blade through point | |
| [Dustline](dustline.workflow.json) | 336 | Vessel with rims | | Drum shell |
| [Household](household.workflow.json) | 204 | Full bookcase | | |
| [Race Master](race-master.workflow.json) | 180 | Barricade sign | | |
| [Railhead](railhead.workflow.json) | 504 | Tower pier | | |
| [Shade](shade.workflow.json) | 340 | Reflector | | |
| [Siege](siege.workflow.json) | 472 | Banded trunk | Iron nose | Timber shaft |
| [Crusader mace](crusader-mace.workflow.json) | 456 | Handle | Head and flanges | |
| [Dustline wheel](dustline-wheel.workflow.json) | 468 | Tread cylinder | | Rim |
| [Household dining table](household-table.workflow.json) | 216 | Full table | | |
| [Race Master cone](race-master-cone.workflow.json) | 276 | Full cone | | |
| [Railhead block semaphore](railhead-signal.workflow.json) | 388 | Mast | | |
| [Shade clock](shade-clock.workflow.json) | 492 | Cabinet | | |
| [Siege wheel](siege-wheel.workflow.json) | 480 | Tyre cylinder | | Hub assembly |
| [Crusader round shield](crusader-shield.workflow.json) | 476 | Board cylinder | | Board cylinder |
| [Dustline open container](dustline-container.workflow.json) | 408 | Two walls, floor, roof and rear | | Rear bulkhead |
| [Household chair](household-chair.workflow.json) | 228 | Seat, legs, stretchers and back | | |
| [Race Master finish](race-master-finish.workflow.json) | 352 | Pylons and span | | |
| [Railhead buffer stop](railhead-buffers.workflow.json) | 344 | Trestle, stop and buffers | | |
| [Shade workshop arch](shade-arch.workflow.json) | 264 | Piers, shoulders and crown | | |
| [Siege gatehouse](siege-gate.workflow.json) | 440 | Towers, arch and parapet | | Arch ring |

## Leave a path through an assembly

For an open prop, feed one Part Bounds node per solid section into Fit Parts. Give that final node the ID `collision`. In parts.json, `shape: "compound"` means to use each entry in `boxes` at the same local pivot. The outer min/max are for broad-phase queries only. A single enclosing box blocks the opening. The exporter rejects direct display pieces in a compound proxy.

The gantry keeps 15.1 m between its posts and 7.35 m under its span. The container opens towards glTF +Z. The chair seat is 0.46 m high. The gatehouse retains a 2.4 m wide entrance under a conservative flat arch proxy. The shoulder boxes on the workshop arch also include space outside the diagonal edges. The shield uses Wheel Bounds for both blocking and damage reception. Its 0.33 m radius excludes the grip and boss.

## Circular patterns and wheels

Connect one offset piece to Radial Repeat, choose the Blender axis (0 X, 1 Y, 2 Z), and set Count and Phase in radians for the initial angle. The rotation axis goes through the local origin. The clock uses the dial centre as its origin, 0.72 m above the base. The mace rotates its flanges around Z. Both wheels turn around X. Wheel Bounds reads the casing before the hub is added, so a projecting axle does not widen the contact patch. The exported 12-sided cylinder uses 44 triangles. Its shape label in parts.json is `cylinder-x`. An engine can use an analytic cylinder with the same centre, width and radius for smooth rolling.

The clock hands, pendulum and signal arm are static subassemblies. A game can pick their animation and interactions. The table's coarse box covers the space below the top, and the cone's box includes the space above its corners.

## Open and build

Use the sibling Asset Tooling checkout with the stock and radial families, the normal Studio producer setup for the editor and runner, and Blender 5.3.0. The producer pin alone predates these families. From ProcGen Studio, set ASSET_TOOLING_BLENDER to the executable and run the following.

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
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --python-exit-code 1 -P scripts/stock-thumbnails.py -- ../models
"$ASSET_TOOLING_BLENDER" -b --python-exit-code 1 -P scripts/stock-blend.py -- ../asset-tooling ../models ../GameParts.blend
bun test ./test/game-parts.integration.mjs
```

Each assembly is a collection asset with a rendered thumbnail and a pivot independent of the inspection layout. In the Asset Browser choose Current File or add a folder containing GameParts.blend to your asset libraries. Drag a collection into a scene for reuse. To edit the original, select a display object and open Geometry Nodes. The other objects in its collection are hidden wireframes. Toggle their monitor icons to inspect them. They read the same tree. Object locations only space the models for inspection. Use Material Preview to see the packed maps. Studio files remain the rebuild source. Blender edits stay in the blend.

## Extend and verify

Duplicate a graph, give it a new document ID and name, and keep the output node IDs `display`, `collision` and optionally `hit` and `hurt`. The Blender adapter accepts the stock and radial groups and their direct settings. The GLBs are local to the same pivot, in metres with glTF Y up. `parts.json` records the bounds of each output. Only display.glb is visible. Each proposed gameplay box is a separate 12-triangle mesh. Hit marks an active striking surface and hurt a target. Activation, damage, sweeps and world placement remain game decisions.

These are local alternatives for repeated use. The arming sword follows Crusader's 0.86 m reach and the ram faces glTF +Z. The bookcase fits Household's 1 × 0.5 × 1.9 m space. AABB proxies intentionally omit small details and can include empty corners. The reflector has no runtime light. No game downloads, simulation rules or releases change here.
