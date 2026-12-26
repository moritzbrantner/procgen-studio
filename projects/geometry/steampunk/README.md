# Brasswater

A modular industrial canal district. Add the directory containing `Brasswater.blend` as a Blender Asset Library. Filter collections by Architecture, Interior, Facade, Street, Machinery, Plumbing or Hardware. Drag a collection into a new scene to use its local origin. Select the display object's Parts modifier to edit the assembly in Geometry Nodes. The individual pieces share their source groups. Duplicate a group before editing its internals for just one piece.

The library uses metres and Blender Z up. Facades face negative Y. Wall bays are 4 m wide and 3 m tall. Allow room for the cornices when placing complete buildings. The example uses about 4.7 m centre spacing. Pipes start at their lower coupling along positive Z. Gears, hands and valve wheels turn about local Z. Teeth and fasteners are visual fittings without precision thread or gear simulation.

Each folder under `models` contains a display GLB with embedded textures and a manifest in glTF coordinates, Y up. Use only the contact files listed in that manifest. Use each box in a compound collider separately so the overhead pipe rack stays open and the footbridge stays walkable. Hurt meshes identify damageable targets. The hammer's hit mesh covers its striking face. Gameplay, timing and damage stay with the consumer. The two example streets use evaluated displays and separate lighting.

## Choose a house

The three houses each have two versions. Use the original for a closed street frontage. For a playable room, replace it at the same origin with the corresponding Interior collection or GLB. Do not layer the two versions. The closed version has a solid core.

| Exterior | Enterable | Storeys | Furnishings |
| --- | --- | ---: | --- |
| townhouse | townhouse-inside | 2 | Writing desk and bedroom |
| emporium | emporium-inside | 3 | Shop counter and two bedrooms |
| beacon | beacon-inside | 3 | Writing desk, bedroom and instrument bench |

Enter from negative Y in Blender. The entrance stays open. Use the individual boxes in the collision manifest and a character controller with a step height of at least 0.20 m. The stair turns right at the rear wall. Each landing opens onto the room in front of it. The roof lantern and vents are decorative.

The inventory check samples a 0.56 m wide, 1.8 m tall player volume at intervals of at most 25 mm from street level up the stairs and back out. It also checks the doorway in the display triangles and rejects a deliberately blocked route. This is a geometric test. It does not simulate an engine's movement controller.

## Exchange Blender files

Use trusted local files. Automatic script execution is disabled. Blender still reads scene data and can resolve local resources. In ProcGen Studio, set `ASSET_TOOLING_BLENDER` to Blender 5.3 and `GEOMETRY_ASSET_TOOLING` to the corresponding stock producer checkout with its dependencies installed. Build the pinned dependencies with `bun run producers workflow-editor workflow-runner asset-tooling`. Omit GEOMETRY_ASSET_TOOLING to use the pinned checkout.

```sh
export GEOMETRY_ASSET_TOOLING="$(realpath ../asset-tooling)"
kit="$(realpath ../steam)"
project=projects/geometry/project.mjs
bun src/cli.mjs studio --project "$project" --workflow "$kit/graphs/clocktower.workflow.json"
bun src/cli.mjs import-blend --project "$project" --blend "$kit/Brasswater.blend"
bun src/cli.mjs export-blend --project "$project" --workflow "$kit/graphs/bolt.workflow.json" --blend /tmp/bolt.blend
```

In the hosted editor choose **Open workflow or .blend** and select an assembly. Save changes before switching. **Export .blend** exports the current workflow. The CLI writes each imported workflow in a fresh directory under the project's imports. Keep the same `--out` for further work. Imports accept up to 48 MiB and Geometry workflows up to 4 MiB each.

Stock and radial assemblies with a `display` output use live Blender groups. Keep role IDs and output wiring intact. The reader preserves the assembly's exposed parameters, group links, labels and positions. It rebuilds the group definitions from the installed producer. Edits inside those groups, new untagged nodes, object transforms and material edits are outside this exchange. In a mixed file the tagged assemblies take priority.

Other workflows export terminal triangle meshes. Ordinary Blender files import visible, renderable mesh objects at their evaluated transforms in the active scene. They become a local geometry source connected to Place Part. Retain the hash-named GLB in the imports folder. Cameras, lights, animation, instances, shader graphs and materials are outside mesh import.

## Build and extend

Run from the Studio checkout. Set `kit` to a new output directory for a fresh library. All Blender renders use the machine GPU lock.

```sh
bun projects/geometry/steampunk/build.mjs "$kit"
bun projects/geometry/steampunk/inventory.mjs "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/stock-thumbnails.py -- "$kit/models"
"$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/stock-blend.py -- "$GEOMETRY_ASSET_TOOLING" "$kit/models" "$kit/Brasswater.blend" "$kit/graphs"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/street.py -- "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/street.py -- --perspective "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/hardware.py -- "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/rooms.py -- "$kit"
bun test ./test/blend.integration.mjs
```

For a single variant, append its ID to the build command. In `kit.py`, use `at` for placement, `row` for linear repeats and `ring` for radial repeats. Reuse a Part object to share one node between branches. Pass the pieces that make contact to `asset` and register the ID under its category in `inventory.mjs`. For example, change the cog diameter and tooth count together in the preset list to keep tooth width proportional. Rebuild dependent assemblies after changing shared recipes. The inventory checks embedded textures, triangle budgets, proxy counts and the pipe rack opening.
