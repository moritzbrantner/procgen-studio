# World building field guide

What to do, what goes wrong and how to check it when you generate terrain, trees, rocks, houses and props with Procgen Studio and its producers. A producer is a tool that Studio runs to make the models, such as Asset Tooling or Worldgen.

Start with the problem you see. Follow the links to the owning repository for setup and current commands. Each command runs from the named checkout. Studio runs against the producer revisions in its [pin file](https://github.com/moritzbrantner/procgen-studio/blob/main/producers.json), which `bun run producers` fetches and builds. Keep the four repositories as siblings for work in the producers and for the guide check. Build before taking the GPU lock, then run one GPU job at a time with `heavy --gpu`. Keep generated assets and licensed inputs local.

## Choose where to make a change

Follow one piece from source to scene. [ProcGen Studio](https://github.com/moritzbrantner/procgen-studio/blob/main/README.md) connects a saved workflow to a producer, records a run and compares outputs. Workflow Editor owns graph editing and persistence. Workflow Runner executes the graph. Production Studio handles approval.

[Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/kit-standard.md) owns generation, licensed sources, materials, level meshes and collision declarations. [Render Engine](https://github.com/moritzbrantner/render-engine/blob/main/docs/consumer-integration.md) reads kit data and draws it. [Worldgen](https://github.com/moritzbrantner/worldgen/blob/main/docs/ownership.md) chooses placements, streams chunks and connects gameplay physics.

**Check** the same piece key and level in the raw bake, delivered bundle and consumer. A malformed mesh in the bundle belongs upstream. A good isolated asset misplaced on a hill belongs in placement. A correct placement with different lighting between WebGPU and WebGL 2 belongs in rendering.

## Find the one owner of terrain, roads, scatter, trees and rocks

Terrain, streets and scatter can be generated in Studio and in Worldgen. One of them owns each. Studio graphs and Asset Tooling's Blender recipes own bounded hero assets: a single tree, a rock, a building, a prop or a kit piece. Worldgen owns what is streamed: terrain, roads and placement, which includes scatter and settlement layout at world scale.

For a bounded asset, Asset Tooling holds the generator and Studio holds the graph that calls it. Change the shape in the generator and the settings in the graph. A Studio graph that makes ground, a street or a scatter is a preview or an input to Worldgen. It is never a second generator for a streamed world. To see what Worldgen makes of a seed and its settlement rules, use Studio's [Worldgen project](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/worldgen/README.md). It runs Worldgen's own [`worldgen-studio`](https://github.com/moritzbrantner/worldgen/blob/main/docs/studio-producer.md) command.

| Overlap | Owner | Owning source and entry point | What the other side is for |
| --- | --- | --- | --- |
| Tree generators | Asset Tooling | MTree: [`world_sources.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/world_sources.py) for broadleaves and Studio's MTree node, our own [Tree](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#tree) for the Woodland and Hamlet graphs, [`mtree_tree.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/mtree_tree.py) for spruces and firs. Start at [Grow trees](#grow-trees-and-diagnose-flat-leaves-or-inverted-bark). | Worldgen picks species and places the published kits. |
| Rock generators | Asset Tooling | [`rocks.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/rocks.py) for bedded outcrops, [`boulders.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/boulders.py) for single stones. Start at [Build rocks](#build-rocks-and-seat-cliffs-in-terrain). | Worldgen's [`rocks.rs`](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/rocks.rs) places kit pieces by geology and makes no rock meshes. |
| Terrain | Worldgen | [`surface.rs`](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/surface.rs). Start at [Fix stepped terrain](#fix-stepped-terrain-and-biome-boundaries). | Studio's [Landforms](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/landforms.workflow.json) are bounded relief patches. Worldgen can blend one into its own ground with [`--landform`](https://github.com/moritzbrantner/worldgen/blob/main/README.md). |
| Roads, streets and paths | Worldgen | [`ways.rs`](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/settlements/ways.rs). Start at [Settlements](https://github.com/moritzbrantner/worldgen/blob/main/docs/settlements.md). | Studio's [Street](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/street.workflow.json) is one swept piece without junctions. [Field path](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/field-path/README.md) composes a 2D tile image. |
| Settlement layout | Worldgen | [`layout.rs`](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/settlements/layout.rs). Start at [Settlements](https://github.com/moritzbrantner/worldgen/blob/main/docs/settlements.md). | Studio's [settlement project](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/settlement/README.md) builds and compares single props. |
| Scatter | Worldgen | `generate_chunk` in [`lib.rs`](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/lib.rs) for the streamed world. Start at [Forests](https://github.com/moritzbrantner/worldgen/blob/main/docs/forests.md). For an imported geography, start at [Ecological scattering](https://github.com/moritzbrantner/worldgen/blob/main/docs/scatter.md). | Studio's Scatter on Surface and Instance on Points in [`starter.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/starter.py) preview a patch. Rock Field in [`geology.py`](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/geology.py) dresses one bounded rock piece. |

**Check** one question before adding a node or a module: does the result have to continue across a chunk border? If it does, it belongs in Worldgen. If it fits in one kit piece with its own origin, it belongs in Asset Tooling with a Studio graph. A counterexample: a longer Street graph still floats or clips on sloped ground, because it reads no terrain. After moving or renaming an owning file, update its row and run `bun run guide --check`.

## Choose an existing generator before building one

Consult [Worldgen's techniques catalog](https://github.com/moritzbrantner/worldgen/blob/main/docs/techniques.md) for prior art. A reference there can be a research lead. The workflows below have adapters in [the Geometry project](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md).

| Need | Start here | Boundary |
| --- | --- | --- |
| House massing | [Hamlet](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/hamlet.workflow.json) uses IRCSS French Houses | One footprint. Use Outpost for modular interiors. |
| Chairs, tables, benches, sofas, plants and flowers | [Garden](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/garden.workflow.json) builds all six with our own Table, Chair, Bench, Sofa, Plant and Flower groups, on the Geometry Nodes library alone | One plain colour per part. The nodes keep their old `infinigen-…` IDs, which Worldgen's interior kit reads. |
| Mountains, cliffs, mesas and riverbeds | [Landforms](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/landforms.workflow.json) and [Badlands](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/badlands.workflow.json) use our own Terrain, Cliff, River, Canyon, Mesa and Volcano groups | One bounded patch of relief. [Worldgen owns streamed terrain](#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks), water and flow. |
| A single boulder or scree stone | [Hamlet](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/hamlet.workflow.json) and both rock fields use our own Boulder group | One plain stone colour. Raise Detail on a hero stone: a small stone at Detail 0.12 keeps only its bowls. |
| Repeated ground plants | [Groundcover](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/groundcover.workflow.json) uses instanced meshes | A preview of one patch. [Worldgen owns scatter](#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks) in a streamed world. Check support for `EXT_mesh_gpu_instancing` in the intended viewer. |

**Check** the [source notices](https://github.com/moritzbrantner/asset-tooling/blob/main/THIRD_PARTY_NOTICES.md) and [pinned source fetcher](https://github.com/moritzbrantner/asset-tooling/blob/main/scripts/fetch-world-sources.ts) before redistributing assets. To extend the library, expose generator settings in the producer, preserve its input seed and receipt, then wire the existing adapter to a saved graph. Compare scale, materials and geometry on two seeds before offering the result to a game.

**Own groups take over from the tools.** A group of ours replaces an external tool's node in the saved graphs once it meets every limit measured against that tool ([oracle parity](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/oracle-parity.md), owned by Asset Tooling) and old and new were looked at side by side. The tool stays as the test's reference. Terrain and Boulder have taken over. Town House and Tree have not yet: their open gaps are listed in the [node documentation](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md). Change a saved graph over with [`scripts/replace-node.ts`](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/replace-node.ts), which the Geometry README describes. Where the new node is taller, the command moves the nodes it would cover down by the height gained and names them. Then run `bun test ./test/world-assets.integration.ts` and `heavy --gpu bun test ./test/geology.integration.ts`.

## Replay a workflow or change a seed

Open the [Geometry Nodes adapter](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md) for node groups or the [settlement catalog](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/settlement/README.md) for authored pieces. Use Studio's `studio` action to edit and `bake` for repeatable output. Save the graph with the run receipt. Record the producer revision and input sources along with the seed.

**Check** identical inputs first. Compare actual transforms, geometry and materials, then vary one meaningful input with [Studio variations](https://github.com/moritzbrantner/procgen-studio/blob/main/src/variations.ts). A changed filename proves nothing. If a node socket changed, review the group interface and reconnect affected links before replay.

## Modify one instance or a shared workflow

In [Studio's Geometry editor](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md#open-and-reuse-a-workflow-node), double-click a workflow node for local edits. Use **Workflow node → Edit shared definition** to update linked instances in the same file. **Parameters** exposes child settings on the parent. Studio owns these bindings and [expands the graph](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/modules.ts) before the producer evaluates the groups.

**Check** a linked pair and a local copy with different widths. Save and reopen the workflow, then preview a nested window. Run `bun test test/geometry-modules.test.ts` and, with the Geometry browser prerequisites, `heavy --gpu bun test/modules.browser.ts`.

## See what a node makes while changing its values

In the [Geometry project](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md), **Split** draws the selected node beside the graph and makes it again when a value or a wire it depends on changes. Choose **Preview** for a larger model alongside its parameters, or **Graph** to stop preview work. [Studio](https://github.com/moritzbrantner/procgen-studio/blob/main/src/workspace.tsx) keeps panel preferences and favorites in the browser. Pin the last node of a chain to watch the result while editing a node before it. The first preview of a large group, such as Town House, builds its nodes for about half a minute; later changes take under a second. Asset Tooling's [preview session](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md) keeps the built nodes and owns the geometry.

**Check** that a preview is not taken for the result: it has no receipt and no run ID. Use **Run workflow** for the verified output; for the same graph its files have the preview's bytes, which `bun test ./test/preview.integration.ts` compares. If the pane shows an error, the picture is the last geometry that worked, not the current graph.

## Grow trees and diagnose flat leaves or inverted bark

The tree build always grows with MTree, also from a custom recipe passed with `--recipe`. Use the [production broadleaf graph](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/trees.workflow.json) and [build instructions](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/README.md). [MTree broadleaves](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-trees.md) use connected forks and folded, stem-attached sprays at the two closest levels. A woodland scatter preview can show the right distribution while missing that foliage treatment. [Pines](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-pines.md) have a separate branch and sprig workflow. Asset Tooling owns the tree generators. Which tree stands where [belongs to Worldgen](#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks).

**Check** Previous build at the same camera and LOD. Hide leaves with Bare branches, inspect the trunk from below and compare the silhouette at grazing angles. A flat textured polygon can look dense from the front. For inside-out bark, run the [winding verifier](https://github.com/moritzbrantner/asset-tooling/blob/main/scripts/verify-tree-winding.ts) from Asset Tooling against the actual installed kit.

```sh
kits=../worldgen/apps/web-three/public/kits
bun scripts/verify-tree-winding.ts Greyhaven_Trees_Bark "$kits"/greyhaven-trees/scenes/*/{default,lod1,lod2}.gltf
```

This checks indexed bark geometry. Inspect the directional impostor in motion in the game. A double-sided shader can hide reversed faces.

## Place bushes, ivy, moss and deadwood

Start with the [undergrowth graph](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/undergrowth.workflow.json). Compare [woodland bushes](https://github.com/moenarch-games/kit-nature/blob/main/kits/woodland-bushes.md), [fallen logs and stumps](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-deadwood.md), [ivy](https://github.com/moenarch-games/kit-nature/blob/main/kits/ivy.md) and [moss](https://github.com/moenarch-games/kit-nature/blob/main/kits/moss.md) before changing [Worldgen's host fitting](https://github.com/moritzbrantner/worldgen/blob/main/docs/ivy-and-moss.md). Review a selected piece against its host at the actual placement scale.

**Check** the trunk base on a slope, the far end of a log and the underside of an ivy strip. Detached roots in the isolated model need a producer fix. If a whole plant floats only on slopes, compare the placement matrix to the drawn ground. For square forest edges inspect [world-space planting](https://github.com/moritzbrantner/worldgen/blob/main/docs/forests.md) across a chunk boundary.

## Tune grass density and foliage lighting

[Greyhaven meadow](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-meadow.md) simplifies blade cards where the bend is small. [Grass Lab](https://github.com/moritzbrantner/worldgen/blob/main/docs/grass-lab.md) covers placement and the kit comparison. [Engine foliage](https://github.com/moritzbrantner/render-engine/blob/main/docs/foliage.md) covers back-face normals, light transmission and card shading.

[Worldgen #244](https://github.com/moritzbrantner/worldgen/issues/244) traced misleading grass differences to comparing moving scenes at different times. The [river benchmark](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md) pins stills to route time. Inspect the rock slope at (608, 800) at 1080p and the forest floor. Compare WebGPU root counts and fingerprints in Camera and capture settings on the same device. Equal tile totals alone cannot rule out a missing patch. [Render Engine #413](https://github.com/moritzbrantner/render-engine/issues/413) concerns a separate one-pixel difference.

**Check** identical camera height, density and wind when comparing two builds. Count visible triangles and inspect alpha coverage, shadow cost and overdraw. A cheaper mesh can shade more pixels. If grass appears black from below, inspect both sides under the same sun before retinting the atlas.

## Build rocks and seat cliffs in terrain

Open [Limestone cliffs](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/limestone-cliffs.workflow.json) and [Mesa scree](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/mesa-scree.workflow.json) to see stones seated on a cliff and around a mesa. Relief, stone and field are our own Cliff, Mesa, Boulder and Rock Field groups. Follow [Geometry setup](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md) and [limestone kit generation](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md). Use [Worldgen rock placement](https://github.com/moritzbrantner/worldgen/blob/main/docs/rocks.md) for the streamed scene. The relief in these graphs is a bounded patch to seat the rocks on. [Worldgen owns the terrain](#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks) they end up in.

Open [Baked cliffs](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/baked-cliffs.workflow.json) to reduce a rock field and bake its surface in the same graph. Bake last: [the maps](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md) hold directions in the mesh's own frame.

Open [Material cliffs](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/material-cliffs.workflow.json) to give the same field one authored stone. A material group feeds Set Material, and [Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#materials) rebuilds its shader nodes in Bake Maps. A mesh that shows a flat colour has not been baked yet. Wire the dressed mesh into Bake Maps → Detailed: the bake reads the surface there, and a detailed mesh from before Set Material bakes its old materials.

Open [Limestone outcrop](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/limestone-outcrop.workflow.json) to build one piece of the limestone kit, with its surface, levels and collision. The kit build runs the same steps.

**Check** contact at the uphill and downhill ends. Studio's patch preview anchors an assembly at one point. Its perimeter can float. Inspect every level's perimeter and collision separately from actual terrain contact. From Studio with producer prerequisites installed, run the real geology check.

```sh
heavy --gpu bun test ./test/geology.integration.ts
```

## Fix stepped terrain and biome boundaries

[Terrain generation](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/lib.rs) blends relief and detail across climate thresholds. [Seed boundaries](https://github.com/moritzbrantner/worldgen/blob/main/docs/seeds.md) blend local layers within a child area. These are different causes of seams. Climate labels can still change sharply for ecology. Switching height formulas at that same threshold produced diagonal ramps.

**Check** [the dryland and tundra boundary](https://moritzbrantner.github.io/worldgen/?view=430,-196,-98,-10) on green hills. Look across it with grass visible, then compare the lattice heights. From Worldgen run both the threshold test and the one-metre survey. For a seam that only appears at distance, inspect [far terrain](https://github.com/moritzbrantner/worldgen/blob/main/docs/far-terrain.md) and shared edge samples.

```sh
cargo test -p worldgen-core climate_thresholds_do_not_step_the_ground
cargo test -p worldgen-core green_hills_dryland_to_tundra
```

## Trace uphill water and straight lake edges

[Worldgen hydrology](https://github.com/moritzbrantner/worldgen/blob/main/docs/river-surfaces.md) supplies levels, depth and current. [Engine water](https://github.com/moritzbrantner/render-engine/blob/main/docs/water.md) turns those inputs into reflections, foam and waves. A low dry vertex once pulled the final row of lake triangles below the waterline. The fix grades the land on both sides of the same contour used by the wet mask.

**Check** [the east bank](https://moritzbrantner.github.io/worldgen/?view=203.5,120,180,-41) on green hills. Inspect the wet and dry vertices at coarse and fine spacing. From Worldgen, read the profile downstream in increasing z. Level pools are valid. A rising water level or a bed above the water needs investigation before changing a shader.

```sh
cargo test -p worldgen-core shore_triangles
cargo run --release -p worldgen-core --example river_profile -- "green hills" plain > river.csv
```

## Author a modular house in Blender

Use the [Village library](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/village.md) to start with individual CC0 parts. Rebuild the [example plans](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village.json), open the generated Village.blend and select a wall. Change **Modifiers → Facade → Bay** to swap the opening and trim together. Drag **Adjustable bay** from the Asset Browser to start a new layout on a 2 m grid. Keep hand edits in a separate file.

To resize an assembly, use the [Village Resize add-on](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village_resize.py) packaged with a fresh build. From its output directory run `blender Village.blend --python open_village.py`. Drag a blue wall handle or orange wing end in Object Mode. The opposite edge stays fixed. A stopped drag means the next 2 m step would break a layout or roof constraint. Finish sizing before editing individual meshes.

For a continuous shell, build the [two-mode comparison](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village-modes.json) with the pinned solver. Compare **Orchard** (kit bays) with **OrchardFree** (metric shell) on the same perimeter. In OrchardFree choose **N → Village → Move a wall by distance → 2 · +X** and enter **0.75 m**. The width stays at 12.75 m after release. Undo restores 12 m. **Build from footprint** offers both construction modes. Use top-down for free dimensions, automatic openings and stacked room layouts on rectangles. Use modular for individual bay controls and authored wings. Top-down JSON uses `footprint` in metres. Modular JSON uses `outline` in 2 m bays.

For rooms and stairs, open the [multi-storey examples](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village-storeys.json). In **N → Village**, choose **1** to see ground-floor access, then **2** to check the stair opening. Move a wall by 0.75 m, check both landings again, and choose **Roof**. **Weavers** and **Watch** exercise opposite flights and rotated entrances. The [shared planner](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/floorplan.py) reserves landing space before geometry is built. Keep irregular footprints open on one storey for now.

For Shooter, start with the [arena gallery workflow](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/shooter-arena.md). It uses the same planner with two opposing ramps. Check the exported centimetre placements against the sibling simulation with [check-gallery.sh](https://github.com/moritzbrantner/asset-tooling/blob/main/test/blender/village/check-gallery.sh). A clear path can cross a hole. Check support as well as clearance. For a complete combat layout, use [Split and Cargo](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/arena_gallery.py) at the same width. Enable **Routes** in the Blender Outliner to inspect both exits and the bridge. Run the same checker on both manifests. It drives the default robot and checks visibility from the proposed spawns. Shooter supplies an infinite floor, so a successful walk can hide a missing tile. The checker also compares the visible floor with the expected grid. The default combat arenas are 40 or 44 m wide and 64 m deep. Review **Pickups** for the rail capacitor over the objective and two flank thrusters. Keep one energy, fuel and ammo station in each half. The checker walks a robot to each service point, drains the corresponding store and holds refill until the simulation credits it. A capacitor boosts an equipped rail gun. It does not grant a gun. Shooter owns playable map registration, capacity, final spawns and balance.

To refresh the playable arenas, copy the reviewed Split28 and Cargo32 JSON manifests into Shooter’s `crates/shooter-sim/content/arenas` and [export the pickup models](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/arena_pickups.py). In Shooter run `cargo test --release --locked -p shooter-sim --test combat -- --ignored --nocapture` with default handling and again with `SHOOTER_HANDLING=arcade`. Check upper-route occupancy before drawing conclusions about the capacitor. Use `heavy --gpu target/debug/examples/menu_views /tmp/combat split cargo` after building the example to inspect actual Practice starts. The client derives the industrial backdrop from the floor footprint and keeps it outside collision.

For modular industrial architecture, build the [Blender bay library](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/arena_bays.py). Match passage and lift sockets at both heights and replace a straight conveyor section with the scanner. Inspect the moving deck in Clearances at frames 1 and 73. The Blender clips demonstrate fit and motion. Shooter owns rider movement and balance.

For complete halls, run the [industrial hall generator](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/arena_hall.py) with `--theme all --width 24 --depth 36 --seed 73 --export`. Open Hall.blend and inspect frames 1, 37, 73 and 109. The [surface bake](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/hall_surface.py) hex-blends concrete before computing normals. Keep stripes and signage aligned on the atlas. The [hall test](https://github.com/moritzbrantner/asset-tooling/blob/main/test/blender/village/halls.py) exercises both exported detail levels and detects a missing span and a repeating source.

For playable Helix and Terminal, follow [Shooter’s hall rebuild](https://github.com/moenarch-games/shooter/blob/main/README.md) in the Maps section. Shooter’s `scripts/hall-layouts.py` edits the laboratory and container routes before Blender exports them. Pack the GLBs and Hall.json from the same run with `scripts/pack-halls.py`. The client shares the arena atlas and loads the baked floor finish. The simulation derives centimetre collision from the exported proxies and sockets. Run `cargo test --locked -p shooter-client --lib baked_walkways` to compare both sets of ramp sockets with physics. Run `cargo test --locked --release -p shooter-sim --test maps --test combat -- hall_ --include-ignored` for connectivity, tracked ascent and bot matches. Inspect the real starts with `heavy --gpu target/debug/examples/menu_views target/hall-matches helix terminal foundry` after building the example. The freight car stays parked in Helix and Terminal.

For halls whose machinery runs, as in Foundry, place a part with `travel`, `dwell` and `phase` (a lift) or with `speed` (a belt) in `scripts/hall-layouts.py`. The module's own `motion` record says which node or surface moves. [Shooter's machinery](https://github.com/moenarch-games/shooter/blob/main/crates/shooter-sim/src/machinery.rs) owns the timetable, collision and riders. Three decisions keep it simple. A lift's height depends on the match tick alone, so nothing travels on the wire and a client predicts it exactly. The car is a solid column down to the pit, so nobody can be crushed underneath, and a skirt modelled below the floor makes that column visible once it rises. A rising deck draws in whoever overhangs it, because the storey above leaves 76 cm over a robot's head. Check a ride with `cargo test --locked --release -p shooter-sim --test machinery -- --include-ignored`. It covers every drive, riders at the deck's edge, a belt's far end, exact prediction and bots riding, with parked machinery and a client on its own clock as negative controls. Film one with the `machinery_ride` example. Swap modules hung above 6 m for their simpler level in the layout: in Foundry that took 80,000 of 277,000 triangles.

For Split and Cargo, Shooter adds end galleries and protected upper starts to the reviewed plan in `crates/shooter-sim/src/combat.rs`. The Blender gallery shows the source plan. Inspect the final upper and lower routes with Shooter’s `arena_views` views 7–9. Run the combat command above with `--include-ignored` in place of `--ignored` to include the scripted tank drives. Check both handling presets. Upper occupancy includes spawns and jumps. Use the scripted drives to establish accessibility separately. The minimap derives from the final simulation pieces. A missing ramp there warrants checking its collision before changing the HUD.

For the surface finish, Shooter’s `scripts/arena-finish.py` uses the [arena atlas layout](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/shooter_arena.py) and [painted metal helpers](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/combat_robot.py). Regenerate the masks with the pinned kit when cells move. Check the existing kit maps too, as they share the material.

For a custom modular footprint, build the [outline examples](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village-outlines.json) with the pinned solver in the Village instructions. Open the adjacent launcher. In a building scene, select a single horizontal mesh face with right-angle corners on the 2 m grid. Choose **N → Village → Build from footprint**. The resulting house opens in a new scene. Test the inside corner of Orchard by dragging it toward the right wall. The return shortens, the valley follows and the last bay stays intact. Press Escape and verify the original outline returns. Inspect Exchange with the roof hidden to check the stair opening.

Keep the authored bay rig and plan sources in Asset Tooling. Use one hydrated [canonical catalog](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/catalog-consumption.md) across worktrees. Let consumers import by content hash into their own disposable stores. Pass one verified parts archive by absolute path to builders across worktrees. Keep each editable Blender workspace in one output directory with its matching launcher and add-on. Point Blender's Asset Library at that directory from other projects. Package a portable copy only for handoff. Keep mutable scenes, run receipts and build directories independent. Use the managed Blender executable by path across checkouts where supported. The installer checks the tool tree and rejects symlinks. Replace a stock installation through the installer because in-place edits to a hard-linked file affect every linked copy.

Use **Wayside** to start a side extension, **Gatehouse** for a double-height spire with opposing wings and **Cloister** for a courtyard. The main wall owns each connection. Read wing rows from outside the wing itself. Pick a doorway on the ground floor with solid upper bays above the joint. The [Blender recipe](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/village.py) validates roof sizes and joint spacing.

**Check** the [saved Blender scenes](https://github.com/moritzbrantner/asset-tooling/blob/main/test/blender/village/verify.py) with the documented command. Compare a doorway with a solid wall in the same socket, then hide the Guildhall roof and inspect the stair opening. At a wing joint, check that the ridge runs out from the host wall and the opening leads through it. Inspect the evaluated mesh because a quaternion import can ignore Euler rotation edits. These are authoring examples. The existing game houses and runtime collision still use the workflow below.

## Build enterable houses and furnish interiors

Use the [Outpost plan](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/outpost/plan.workflow.json) for a fast layout check without Blender. Then follow the [full house workflow](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/outpost/README.md) to assemble [textured modules](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/outpost-kit.md). Review [furniture](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/settlement/furniture.workflow.json) independently before testing [Worldgen interiors](https://github.com/moritzbrantner/worldgen/blob/main/docs/buildings.md).

**Check** a doorway, threshold, tight corner and approach on sloped ground. Hide the roof to inspect floors. A thin double line at a wall corner can be protruding plaster geometry. Compare an isolated module and a joined pair before adjusting depth bias. Run the [interior walk](https://github.com/moritzbrantner/worldgen/blob/main/apps/web-three/scripts/walk-interiors.ts) for gameplay clearance.

## Lay out streets and field paths

[Worldgen owns roads, streets and settlement layout](#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks) in a streamed world. Change those in its [settlement ways](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/settlements/ways.rs). The Studio graphs below make a single piece or a 2D layout.

Use the [street graph](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/street.workflow.json) for a Geometry Nodes assembly. Choose the [field path workflow](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/field-path/README.md) for tile connectivity. Wave Function Collapse uses connection codes, weights, pinned cells and a solver budget. Its image preview establishes adjacency. A walkable road still needs a surface and a placement in the consumer.

**Check** a fixed seed twice, then change only the seed and verify the pin stays in place. Try incompatible neighbouring pins as a negative control. For settlement dressing start with the [market graph](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/settlement/market.workflow.json).

## Verify collision and walk-through pieces

Read the [kit descriptor](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/kit-standard.md) first. Studio's [foliage inspector](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/README.md) overlays the delivered proxy. [Browser collision](https://github.com/moritzbrantner/worldgen/blob/main/docs/terrain-collision.md) uses Rapier. A convex trunk uses the producer's point cloud. A concave rock can need indexed triangles. A piece explicitly marked none should remain walk-through.

**Check** the proxy with the same asset key and transform as the visible instance. Verify the trunk base, a narrow gap and a concave opening. Run the [push check](https://github.com/moritzbrantner/worldgen/blob/main/apps/web-three/scripts/check-solids.ts) from Worldgen with the fetched kit. Avoid adding replacement boxes in the consumer.

```sh
cd apps/web-three
bun scripts/check-solids.ts
```

## Reduce triangles and preserve normal maps

Use [Geometry application LODs](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/README.md) with `--lods` for triangle meshes. Compare the raw run with its portable `lods/` kit. [Producer profiles](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md) also handle existing runs. Curves, points and instance-only outputs stay in the original run.

**Check** silhouette and texture detail at actual switch distances. Preserve geometry for outlines and openings. Use baked normals for smaller relief. Verify the UV set and [normal map space](https://github.com/moritzbrantner/render-engine/blob/main/docs/consumer-integration.md), especially on rotated instances. Object-space maps need the instance normal transform. A normal map cannot restore a lost outline or collision.

**One material for a set.** To draw several baked pieces with one material, end the graph with Pack Atlas, as [Limestone rocks](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/limestone-rocks.workflow.json) does for three pieces of the limestone kit. It copies every piece's maps texel for texel and only moves the UVs, so pack after the bake. Grade Stone then gives the packed atlas the rock kits' colours: grade after packing, since the grade softens colour over a share of the whole image. Asset Tooling owns the [operation](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md) and the measures. Check a set with `heavy --gpu bun test ./test/limestone-rocks.integration.ts` in procgen-studio. A map that is one value everywhere, as these rocks' roughness is, cannot show a wrong rectangle: judge it on colour and normals.

## Diagnose LOD popping and performance

Use the [published LOD audit](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/lod-audit.md) for the audit method. Its historical numbers describe a particular release. [Worldgen transitions](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-scene/src/transition.rs) pair the selected levels. [Render Engine](https://github.com/moritzbrantner/render-engine/blob/main/docs/consumer-integration.md) applies complementary dither coverage. Inspect overdraw and shadows while both levels are present.

**Check** a slow approach, retreat and stationary camera at the switch. Compare fixed levels before attributing a pop to fading. Use the same seed, quality, resolution, device and renderer for timings. Keep cold loading separate from steady motion. Start with [existing hot paths](https://github.com/moritzbrantner/worldgen/blob/main/docs/hot-paths.md) and the [scene route](https://github.com/moritzbrantner/worldgen/blob/main/docs/scene-acceptance.md). A screenshot establishes appearance only.

## Product quality backlog

Start with the first unresolved outcome below. GitHub holds the current state and acceptance checks. This order reflects the December 2026 measurements and can change when a fresh capture changes the diagnosis.

**Browser flight regression check.** Worldgen `d9349ba` met [#245](https://github.com/moritzbrantner/worldgen/issues/245) in both 1080p High rounds on an RTX 3060 Ti. WebGL 2 callback p95 reached 16.5 ms, close to the 16.67 ms budget. Keep the [old failing route](https://github.com/moritzbrantner/worldgen/blob/main/docs/benchmarks/routes.json) as a negative control. Repeat the [strict benchmark](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md) against a fresh reference. Check chunk upload p95 alongside CPU and callback intervals. Staging [instance edits](https://github.com/moritzbrantner/render-engine/blob/main/src/renderer/retained.rs) exposed stalls during [mesh uploads](https://github.com/moritzbrantner/render-engine/blob/main/src/mesh_pool.rs). Compare grass roots and forest levels at matched poses before accepting a speedup. Track startup and isolated hitches in [#160](https://github.com/moritzbrantner/worldgen/issues/160) and [#207](https://github.com/moritzbrantner/worldgen/issues/207).

**Native terrain coverage.** At a crossing, [Worldgen #246](https://github.com/moritzbrantner/worldgen/issues/246) found that the [viewer](https://github.com/moritzbrantner/worldgen/blob/main/apps/wgpu-viewer/src/scene.rs) dropped outgoing tiles while the uploaded far mesh still had holes for them. Match near tiles to the uploaded cutouts until the replacement arrives. Warm only the next ring within the [runtime cache](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-runtime/src/lib.rs). Run the [timed routes](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md) with `--cases river-field river-kit valley-1m --strict`. Inspect `uncovered_chunks` separately from missing detail and fallback LODs, especially at frames 415–419. Settled captures can hide late swaps. Check startup time and upload counts when increasing prefetch.

**House inspection.** [Worldgen #247](https://github.com/moritzbrantner/worldgen/issues/247) showed how a camera aimed correctly at a building could miss its wall joints behind a tree. The [shared selector](https://github.com/moritzbrantner/worldgen/blob/main/crates/worldgen-core/src/acceptance.rs) samples sightlines from the foundation to the roof while keeping the same building and forest. Check both `green hills` and `other` with trees enabled. Rebuild the [inspection references](https://github.com/moritzbrantner/procgen-studio/blob/main/docs/visual-inspection.md) after camera changes. Do not compare pictures or frame costs across different poses.

**Next landscape pass.** Follow the existing [landscape campaign](https://github.com/moritzbrantner/worldgen/issues/179). Check [drainage](https://github.com/moritzbrantner/worldgen/issues/181), [cliff contact](https://github.com/moritzbrantner/worldgen/issues/182), [lake outlets](https://github.com/moritzbrantner/worldgen/issues/183) and [currents](https://github.com/moritzbrantner/worldgen/issues/185) together on the [mountain-to-lake route](https://github.com/moritzbrantner/worldgen/issues/188). For source assets, inspect [trunk attachment data](https://github.com/moritzbrantner/asset-tooling/issues/1135) and [rock formations](https://github.com/moritzbrantner/asset-tooling/issues/1146) in isolation before changing placement. Recheck old reports against current kits before reopening work.

**Check** the [visual inspection](https://github.com/moritzbrantner/procgen-studio/blob/main/docs/visual-inspection.md) and [benchmark](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md) evidence. Save exported notes as `review.json` beside `report.json`. Run `bun run quality path/to/review.json path/to/summary.json` in Studio for Markdown evidence. Either input works alone. Only explicit Issue decisions appear from a review. Benchmark warnings and nonzero missing-frame counts are leads. Check relative regressions separately with Worldgen’s `--baseline`.

Search the owning repository for the same symptom in open and closed issues. Record one outcome per issue, the exact inputs and revision, the observed result, the expected result, a counterexample and what stays unchanged. After a fix, repeat the same views and timings, attach the result and update the order here. Keep generated kits and raw runs local.

## Inspect visual changes

Use the [visual inspection workflow](https://github.com/moritzbrantner/procgen-studio/blob/main/docs/visual-inspection.md) for before and after comparisons of Worldgen or producer PNGs. Run `bun run inspect-world BEFORE AFTER NEW_DIRECTORY --repeat CONTROL` in Studio with an independent repeat of the reference. Open the local report, inspect flagged patches, scrub both native flights and export review notes.

Try the [forest comparison](https://moritzbrantner.github.io/procgen-studio/forest/) on a single saved view. Move the divider across the treeline, select **Differences**, then export a note. The [gallery build](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/pages.ts) uses the same inspector as a local review. Use a fresh capture for decisions about current builds.

**Check** the [river route](https://github.com/moritzbrantner/worldgen/blob/main/docs/scene-acceptance.md) twice unchanged and once with `--no-forest`. Look for detached roots, reversed trunk faces, wall seams, shoreline cuts and LOD pops. A persistent defect can be identical in both builds. Verify geometry and timing separately.

## Benchmark rendering and player movement

Follow the [Worldgen benchmark guide](https://github.com/moritzbrantner/worldgen/blob/main/docs/render-bench.md) to build the release viewer and browser preview, warm the Playwright cache and fetch the kits. From Worldgen run the [collector](https://github.com/moritzbrantner/worldgen/blob/main/scripts/render-bench.py) directly. It acquires the GPU locks for each case. Each output directory must be new.

```sh
out=$(mktemp -d)
url=http://127.0.0.1:4173/
python3 scripts/render-bench.py "$out/routes" --url "$url"
python3 scripts/render-bench.py "$out/player" --url "$url" \
  --cases webgpu-reverse webgpu-orbit webgl2-orbit webgl2-reverse
```

**Check** `summary.md` before comparing `summary.json` with the [route baseline](https://github.com/moritzbrantner/worldgen/blob/main/docs/benchmarks/routes.json) or [player baseline](https://github.com/moritzbrantner/worldgen/blob/main/docs/benchmarks/player.json). Compare the same device, browser and kits. On the flight, inspect missing chunks alongside frame costs. In a sprint, verify actual movement. A blocked player makes a cheap benchmark. Browser animation intervals, WebGPU timestamps and WebGL synchronized wall times answer different questions. Use `--strict` to fail on budget misses even when performance stayed unchanged.

## Diagnose missing kits or a stale deployment

[Rolling releases](https://github.com/moritzbrantner/asset-tooling/blob/main/.github/workflows/publish-releases.yml) replace assets after a producer merge. [Worldgen Pages](https://github.com/moritzbrantner/worldgen/blob/main/.github/workflows/pages.yml) fetches kits during its own build. A successful merge can leave the deployed world serving the old trees. Check release publication time against the consumer fetch step.

**Check** the release checksum, extracted manifest and deployed manifest separately. Only refresh a local kit after preserving any unpublished candidate. The [forest fetcher](https://github.com/moritzbrantner/worldgen/blob/main/apps/web-three/scripts/fetch-forest-kits.sh) verifies the archive checksum. From Worldgen compare installed and served bytes for the same kit.

```sh
set -o pipefail
kit=greyhaven-trees
sha256sum "apps/web-three/public/kits/$kit/manifest.json"
curl -fsSL "https://moritzbrantner.github.io/worldgen/kits/$kit/manifest.json" | sha256sum
```

If they differ, identify which build each represents. If they match, check the scene path named by the error and its referenced buffers. A manifest match alone cannot prove every file loaded.

## Reuse a prop assembly and its contact geometry

Open the [stock graphs](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/game-parts/README.md) with the [Blender stock family](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/stock.py). Join the pieces that make contact before deriving their bounds. Connect decorative pieces only to the display branch when they should not affect the box.

**Check** with `bun test ./test/game-parts.integration.ts` using the local producer. Fewer shelves should cost fewer triangles while leaving the case's footprint alone. A wider tyre should expand Wheel Bounds without moving the hub target. Use [Radial Repeat](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/geometry_nodes/radial.py) for treads, dial marks and flanges. A sword guard connected to Hit instead of the blade misses the tip. If a gate stops traffic, check whether the consumer uses each box in the [compound proxy](https://github.com/moritzbrantner/asset-tooling/blob/main/scripts/finish-stock.ts). The outer bounds cover the passage. The integration test checks the central opening and a path through a pier.

## Move procedural parts between Blender and Studio

Open a trusted library with **Open workflow or .blend** in the hosted Geometry editor. The [Blender bridge](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/blend.py) reads exposed sockets and wires in tagged Studio assemblies. A plain scene supplies evaluated mesh geometry. Keep its imports directory with the workflow. For an editable example, use the [Brasswater kit](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md).

**Check** with `bun test ./test/blend.integration.ts` using the local stock producer and Blender. Changing a tooth array from ten to thirteen in Blender should change the Studio count. An ordinary translated cube should keep its position and twelve triangles on a second import.

## Keep a house entrance and staircase open

Replace the closed shell with its matching Interior variant. In Blender the front faces negative Y. In glTF the street is on positive Z. Read each collision box from the variant’s manifest. Using the overall bounds fills the rooms.

**Check** the [walk through each house](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/walk.ts) with `bun projects/geometry/steampunk/inventory.ts "$kit"`. It checks the visible doorway separately from the contact geometry and exercises the return journey from the top floor.

## Join the floors of a house with stairs

A finished room on every storey is no way up. The first interiors of the [regional houses](https://github.com/moenarch-games/kit-houses/blob/main/houses/README.md#stairs-between-the-storeys) were closed boxes on top of each other, and pictures of single rooms did not show it. Their [staircase](https://github.com/moenarch-games/kit-houses/blob/main/houses/stairs.ts) works from a room's size and the storey's height. One opening then has to pass through everything between two rooms: the ceiling, its joists, the floorboards, the contact slabs and, in a combined view, the exterior's wall ends, floor bands and jetty joists. Keep all storeys on the ground floor's opening where an upper floor juts out. Check the head as well as the feet: with treads 25 cm deep, a person 1.8 m tall met the ceiling's edge on the third step.

**Check** with `bun run test` in kit-houses, which walks on Asset Tooling's [character controller](https://github.com/moritzbrantner/asset-tooling/blob/main/scripts/stock-walk.ts). It walks up and down through every plan that has more than one floor, and must fail with a closed ceiling. Then look at each storey from the same camera before and after. A Rapier character can freeze at a riser even on a bare flight of steps, so use an exact swept box to judge the geometry.

## Change a repeated assembly

The [stock family compiler](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-families.ts) owns reuse across buildings and props. Open families.json in the Geometry editor. [Focus a branch](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/family-document.ts) to keep downstream consumers intact. Inspect the revision and its users before applying a shared change. Save the library for local exceptions. The [build adapter](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-build.ts) keys reuse on effective settings and verified outputs so a protected override can keep its mesh. The [family recipe](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md) owns storey layout and contact placement.

**Check** with `bun test ./test/stock-families.test.ts`. Changing a shared sill should reach two houses while respecting a local sash override. A three-storey variant must regenerate its stair contacts. Run `heavy --gpu bun test ./test/stock-build.integration.ts` to check a damaged export and a surface-only change on a second asset family.

## Place a rig, a prop or a plant

The [release importer](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/release-library.py) owns the editable Blender collection and action copies. Use the [placement modifier](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/collection-placement.py) when the same hierarchy should repeat. Original release files remain the reference for runtime wind, skin and contact data. Follow the [build steps](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#use-existing-releases-in-blender).

**Check** that one and three row entries produce proportional mesh counts and restoring a scatter seed restores the same positions. A library that still depends on the test collections must fail the portability check.

## Vary models without moving the placement points

The [collection modifier](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/collection-placement.py) owns point placement and model selection. Change Variation Seed for a different mix at the same locations. Keep each rig and its clothing together under a single child collection. The [release importer](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/release-library.py) excludes skeleton display shapes.

**Check** with the [variation examples](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#mix-complete-characters-and-plants). Run both a row of residents and a marsh scatter. Restoring the seed should restore all mesh and armature transforms. Passing a library with a visible bone helper must stop the build.

## Review a finish or a distant seam

Use the [material workshop](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#inspect-and-repaint-the-library) on the delivered kit. The browser and GLB export use [Asset Tooling’s surface generator](https://github.com/moritzbrantner/asset-tooling/blob/main/src/stock-surface.ts). A profile can change a whole collection or just a family. The level selector keeps the camera fixed to expose changes at a switch. Check the density overlay before changing texture resolution. Pink faces have a collapsed surface or UV triangle. [Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/scripts/stock-uv.ts) owns repair during stock reduction and packing. Leave the full-detail workflow intact when only a reduced level has the problem.

**Check** the workshop browser test against the exported boiler. It reads the actual texture bytes back from the GLB. Compare a matched camera flight in Worldgen and repeat the contact checks after repacking.

## Fit a character and a held object

The [assembly script](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/character-library.py) reads the [garment coverage](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/humanoid-clothing.md) and [socket frames](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/humanoid-sockets.md) from verified releases. Use the [resident recipes](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/residents.json) to select a fit, dyes and compatible pieces. Keep one rig for body and clothing and import motion with its matching skin joint list. A clip imported without skin can yield independent object tracks and leave the character in its rest pose.

**Check** that both recipes reopen, the moving garment vertices follow the rig, and the hand-relative equipment matrix stays fixed. Use [the Blender instructions](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#assemble-an-animated-resident) to compare the three garment levels. Check the stance visually for grip or clothing intersections.

## Plant a bounded shoreline

Use [habitat presets](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/habitats.json) for a local planting study. The [Blender assembly](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/plant-habitat.py) filters a surface before passing it to the existing placement modifier. [Asset Tooling’s trees](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-trees.md) supply the wind channels and distant cards. Worldgen remains responsible for placement across chunk borders.

**Check** that disabling all suitable faces empties the patch, moving time bends plants, restoring the seed restores the layout and switching to distant plants keeps every origin. Follow [the shoreline workflow](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/foliage/README.md#build-editable-shoreline-studies).

## Walk between connected rooms

Choose a wing, occupancy and basement in the [quayside family](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/quayside.json) before linking the graph. The [builder](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/build.ts) keeps the source recipe with the linked assemblies so a later material edit preserves the layout. [Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/stock-library.md#check-a-connected-house) owns local room bounds, paths, collision and panel bindings. The [Workshop](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-rooms.ts) reads these same records for floor sections and eye-level inspection. Panel poses are temporary and belong to full detail.

**Check** both directions through every stair and doorway with the producer's player-box sweep. Repeat with each portal closed. Run the [browser check](https://github.com/moritzbrantner/procgen-studio/blob/main/test/stock-rooms.browser.ts) on the packed Workshop to exercise the two initial shutter states, floor sections and door controls.

## Assemble a local district

Use the [waterfront recipe](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/waterfront.json) for two facing streets. Asset Tooling owns [placement and collision checks](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/stock-library.md#build-and-check-a-waterfront). Keep the generated block plan with the checked meshes. The [Workshop](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-workshop.ts) uses that geometry and the checked route. The [Blender assembly](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/waterfront.py) uses the same transforms and pavement cuts with editable source collections. Worldgen owns terrain and streaming. The local plan makes no cross-chunk decisions.

**Check** two seeds in [the review runner](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/review.ts), compare near, pullback, far and return views, and run the walk check on both. Use the [district browser check](https://github.com/moritzbrantner/procgen-studio/blob/main/test/stock-district.browser.ts) to inspect the crossing and return to individual edits. Reopen each Blender scene to verify packed images, live construction groups and animated residents.

## Carry motion into the runtime preview

Use the [runtime exporter](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/stock-runtime.py) to freeze the selected fit and preserve the common skeleton, hand attachments and joint guides. A plant patch carries one shared mesh per prototype with its placement transforms. The [motion inspector](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-motion.ts) reads these GLBs directly. Its wind uses the same local bend, flutter and phase inputs as the [growth graph](https://github.com/moritzbrantner/procgen-studio/blob/main/scripts/plant-habitat.py).

Use seconds to compare poses. The [playhead](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-playback.ts) samples elapsed time directly. Feeding the rounded scrubber back into the clock made idle advance by 18% at 120 Hz and 21.6% at 144 Hz over the same half second. A plant’s ten-second scrub window repeats while its wind continues. Resetting that wind at the boundary can move a reed tip by over 20 cm in one step.

**Check** that each GLB passes validation. The [Workshop packer](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/stock-workshop.ts) shares identical byte ranges across levels. Run `bun test/stock-resources.check.ts /work/Workshop.html /work/motion` to compare each reconstructed model and its exported events with the source. Run the [playback test](https://github.com/moritzbrantner/procgen-studio/blob/main/test/stock-motion.browser.ts) on a freshly packed Workshop. Idle should reach 20% after half a second at all four tested rates. Pause a walk, turn on its guides and switch garment detail. Check that the pose, guides and camera persist. Inspect moving plants on both sides of ten seconds. An all-zero wind field can pass file validation and still produce a static stand.

Use [resident selections](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/residents.json) for actions from multiple clip families. A catalogue entry needs matching channels and rest joints. Fit the grip after selection, then check support on the dressed body. Reopen the Blender action, change one heel release marker and export both residents. The changed interval should move by the edit in seconds and the other role should stay identical. Run `test/stock-support.browser.ts` to check the moving ground, source events, worst frame and missing markers across clothing levels.

For close views, [inspect the resident](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#inspect-a-resident-up-close) with small movements enabled. Compare a glance during a hammer transfer with the same frame at rest. The free fingers can curl while the working hand stays on its target. Switch to distant clothing to drop the facial shapes.

Use **Fitted movement** for the [live Workshop comparison](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#compare-live-movement). Advance the cycle by travel relative to support. Keep the outgoing direction while a guard interrupts the walk. Test a stationary actor on a moving deck, check a split stair releases the ankle, and inspect both marked frame count and drift in the saved take. Run `test/stock-travel.browser.ts` with both fitted actors. The fitted view is an optional presentation correction.

For a transition check, use **Live motion** in the [Workshop](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md). Replay one recorded turn and guard on both sides, then switch clothing during the fade. Compare the blade step at the guard request with the time to full clip weight. The largest displacement in the entire take can occur during the turn. Use the complete world transform of the guide, including scale. Run `test/stock-live.browser.ts` with the packed residents and both districts. Check doorway clearance independently with Asset Tooling’s crossing test. The preview follows the supplied path and cannot establish gameplay collision or combat timing.

### Where should I put a reusable surface technique?

Place a **Surface and mesh techniques** node on the display branch. Split solid proxies before removing any faces. A connected strength takes precedence over the family paint profile, even at zero. Use distinct named finishes for branches with different treatments. [Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/stock-library.md#use-technique-nodes) owns the Geometry Nodes groups and baked maps. Studio exposes the same groups in the [palette](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/catalog.ts) and [editable examples](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/techniques.ts).

**Check** the [Blender round trip](https://github.com/moritzbrantner/procgen-studio/blob/main/test/stock-techniques.integration.ts) for the panel, sleeve and reed. Confirm the collision shape is still closed, the UVs stay in the chosen band and wind weights vary from root to tip. Save a changed decal strength with the [editor check](https://github.com/moritzbrantner/procgen-studio/blob/main/test/stock-families.browser.ts).

## Keep steps on moving surfaces

Use the [fitted travel inspection](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#check-fitted-travel) to compare a walk on a stationary floor and a rotating deck. Carry targets and measured support points in deck coordinates. Measure drift only during held intervals and report how much of the walk they cover. A split stair or a missing ledge should release the foot.

**Check** each direction on both body fits before adding a new gait.

## Carry a tool while using furniture

[Inspect the Locksmith](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/README.md#approach-a-chair-and-reach-for-a-handle) at the chair and door. Give one socket ownership of the tool and bring the supporting hand to a target in tool space. The contact interval belongs to the role. The handle belongs to the leaf.

**Check** that reversing before seat contact leaves the actor standing and blocking the exit keeps the actor seated. Measure the second palm on the actual tool. Mirror the door and move it out of reach to expose stale world targets.
