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
project=projects/geometry/project.ts
bun src/cli.ts studio --project "$project" --workflow "$kit/graphs/clocktower.workflow.json"
bun src/cli.ts import-blend --project "$project" --blend "$kit/Brasswater.blend"
bun src/cli.ts export-blend --project "$project" --workflow "$kit/graphs/bolt.workflow.json" --blend /tmp/bolt.blend
```

In the hosted editor choose **Open workflow or .blend** and select an assembly. Save changes before switching. **Export .blend** exports the current workflow. The CLI writes each imported workflow in a fresh directory under the project's imports. Keep the same `--out` for further work. Imports accept up to 48 MiB and Geometry workflows up to 4 MiB each.

Stock and radial assemblies with a `display` output use live Blender groups. Keep role IDs and output wiring intact. The reader preserves the assembly's exposed parameters, group links, labels and positions. It rebuilds the group definitions from the installed producer. Edits inside those groups, new untagged nodes, object transforms and material edits are outside this exchange. In a mixed file the tagged assemblies take priority.

Other workflows export terminal triangle meshes. Ordinary Blender files import visible, renderable mesh objects at their evaluated transforms in the active scene. They become a local geometry source connected to Place Part. Retain the hash-named GLB in the imports folder. Cameras, lights, animation, instances, shader graphs and materials are outside mesh import.

## Build and extend

Run from the Studio checkout. Set `kit` to a new output directory for a fresh library. All Blender renders use the machine GPU lock.

```sh
bun projects/geometry/steampunk/build.ts "$kit"
bun projects/geometry/steampunk/inventory.ts "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P scripts/stock-thumbnails.py -- "$kit/models"
"$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/stock-blend.py -- "$GEOMETRY_ASSET_TOOLING" "$kit/models" "$kit/Brasswater.blend" "$kit/graphs"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/street.py -- "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/street.py -- --perspective "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/hardware.py -- "$kit"
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P projects/geometry/steampunk/rooms.py -- "$kit"
bun test ./test/blend.integration.ts
```

For a single variant, append its ID to the build command. In [`kit.ts`](kit.ts) and [`fittings.ts`](fittings.ts), use `at` for placement, `row` for linear repeats and `ring` for radial repeats. Run `bun projects/geometry/steampunk/kit.ts [FAMILY.json]` to print every list. Windows are lit by the order they are built in, so adding one changes later ones. A deliberate recipe change also changes the digests in `test/stock-families.test.ts`. Reuse a Part object to share one node between branches. Pass the pieces that make contact to `asset` and register the ID under its category in `inventory.ts`. For example, change the cog diameter and tooth count together in the preset list to keep tooth width proportional. Rebuild dependent assemblies after changing shared recipes. The inventory checks embedded textures, triangle budgets, proxy counts and the pipe rack opening.

## Edit a family

Run from the Studio root with GEOMETRY_ASSET_TOOLING pointing at the companion checkout containing stock-build.ts. Use the pinned Blender executable in ASSET_TOOLING_BLENDER. GAME_PARTS_CACHE can point at a shared producer cache.

```sh
bun projects/geometry/steampunk/library.ts /tmp/linked
STOCK_FAMILY=$PWD/projects/geometry/steampunk/foundry.json heavy --gpu bun projects/geometry/steampunk/build.ts /tmp/changed sash townhouse-inside
STOCK_LINKS=/tmp/linked/families.json heavy --gpu bun projects/geometry/steampunk/build.ts /tmp/edited sash townhouse
```

The first command compiles the Brasswater recipes and all game-parts lists. In families.json, change a definition's settings and increment its revision to update every instance. Set overrides on an assembly instance to keep a local choice. Keep the definition IDs and port names stable. Studio opens the expanded workflows and Blender uses frames to group related nodes. Save shared edits in the source library. Editing one expanded graph does not write back to the library.

Use foundry.json as an example for changing house dimensions, storeys, finish, window lighting, seed, detail, budget and interior selection. [`family.ts`](family.ts) validates the controls. Generate fresh recipes when changing structure. STOCK_LINKS takes precedence over recipe generation. Build to a fresh directory to avoid mixing old and new variants.

Copy library.json beside steam/models and models. Adapt roots and parts to the actual selection. Declare roles, budget overrides and connection points in metres. Run the producer's stock-build.ts with the copied file and a new kit path, then stock-walk.ts on that kit. For a renderer comparison, set WORLDGEN_VIEWER and WORLDGEN_KIT_ROOT and run `bun projects/geometry/steampunk/review.ts KIT NEW_DIRECTORY`. This runs serialized GPU flights and saves frames and metrics. Edit district.json for another placement pattern or pass a third argument containing an array of seed, world and light settings.

## Use existing releases in Blender

Start with the verified catalog produced by Asset Tooling's collect-library.ts. Use a fresh destination. Install the KTX command line tools for shared PNG textures. Without ktx, Blender 5.3 uses its native texture loader. The first command below acquires the GPU lock per release. Omit the names to include every release containing glTF or GLB files.

```sh
bun scripts/release-library.ts /work/verified /work/library greyhaven-marsh-plants climbing-kit villagers
heavy --gpu "$ASSET_TOOLING_BLENDER" -b -t 4 --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/collection-placement.py -- "$GEOMETRY_ASSET_TOOLING" /work/library /work/library/Placement.blend
```

Add the output directory under Preferences → File Paths → Asset Libraries. The libraries store collection assets and actions. Open the Asset Browser to find them by key, release or variant. The opening scene can be empty. Link or append a collection, then use **Place a collection** as a Geometry Nodes modifier on a plane. Assign Asset and optionally Distant. Adjust Count and Pitch for rows, or enable Scatter and set Density and Seed. Use Distant is a manual preview. Collections stay linked during placement. Keep the rig as a whole when using a character.

The modifier build checks three sample collections before saving an independent node group. Only the test needs those libraries. To add a release, include its extracted directory in the verified catalog and select it by name. Imported scenes retain their source key and manifest digest as collection properties. The release importer does not reconstruct the original generators or convert game shader logic. For packed multi-scene levels, use the original scene bindings when selecting levels in an engine.

## Mix complete characters and plants

Generate Placement.blend first using the preceding commands. Rebuild any older imported rig library with the current release importer to exclude Blender bone display shapes. Include villagers, greyhaven-marsh-plants and climbing-kit in the library. Then run the following from the Studio root with an existing empty destination.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b -t 4 --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/variation-sets.py -- /work/library/Placement.blend /work/library projects/geometry/steampunk/variation-sets.json /work/examples
```

Open Canal residents.blend or Marsh border.blend and select the plane. The Geometry Nodes modifier uses the whole child collection at each point. **Mix Children** expects one child collection per model. Keep it off for an individual rig. **Variation Seed** changes the selection, scale and heading. **Seed** moves the scatter points. Size Spread is a fraction of the base scale, and Yaw Spread is in radians. A distant palette must have the same ordering as its near palette. Characters sharing a model inherit the same animation.

Add a preset with a release, a name, at least two model keys, a Variation Seed and placement settings. Use a simple filename for the name. The optional low field names a separate variant shared by those models. The builder checks for split rigs, visible bone helpers, variation, repeatability, alternate detail when present, and unchanged placements on reopening.

### Edit linked components in Studio

Open the generated `families.json` in the Geometry editor. Select an assembly and a node, then use **Focus** to work on its input branch. The breadcrumb returns to each parent. Open the revision summary to find every assembly using the definition. Changing assemblies keeps edits as local overrides. Use **Apply shared edits** before switching to advance the definition for all inheriting instances. **Save library** downloads the linked file. **Save workflow** exports just the whole current assembly, including any rewiring. Linked editing supports settings and layout changes. Save structural changes as a workflow.

```sh
STOCK_LINKS=/path/to/families.json heavy --gpu bun projects/geometry/steampunk/build.ts /path/to/output
heavy --gpu bun test/stock-build.integration.ts
heavy --gpu bun test/stock-families.browser.ts
```

Use a dedicated build folder. Reuse it for later changes and read `stock-report.json` after each run. The report covers the requested keys only. Moving nodes refreshes the workflow, changing an inherited input regenerates affected assemblies, and changing a finish can use a verified Studio run. The disposable `.stock` index stores hashes of every delivered file. Remove it to force a fresh assembly pass. The producer's per-node cache and independent verification still apply. The browser check needs Playwright Chromium and accepts PLAYWRIGHT_MODULE and FAMILY_SCREENSHOTS.

### Inspect and repaint the library

Build a portable page from the local runtime package and a surface profile. Use the same Asset Tooling checkout that generated the stock surfaces. The page embeds the models and shares identical image and buffer data. It works offline in a WebGL browser.

```sh
bun projects/geometry/stock-workshop.ts /path/to/runtime projects/geometry/steampunk/canal.json /path/to/Workshop.html
STOCK_LINKS=/path/to/families.json STOCK_FAMILY=/path/to/profile.json heavy --gpu bun projects/geometry/steampunk/build.ts /path/to/output
heavy --gpu bun test/stock-workshop.browser.ts /path/to/Workshop.html /path/to/output/models/boiler/display.glb
```

Search by family, key or contact role. Select a detail level or scrub its reference distance to compare levels from the same camera. This uses the kit's reference thresholds. The consumer may choose a different level for a given viewport. Turn on the collision, hit, hurt or navigation overlay where available. UV density shows each triangle's ratio of texture area to surface area. The memory estimate counts RGBA textures with mipmaps per material before runtime compression or sharing.

Edit project defaults or switch to Current family for an override. The interior and exterior of each building share one finish. A disabled project slider has a local override. Select a material to inspect colour, normal and packed maps. Save a PNG by clicking it, or export the four masks. **Save profile** downloads the settings. Rebuild with the same linked library to apply them. Review a new runtime package before use. The browser check expects the complete 75-part kit and a boiler exported with the same profile.

Use `STOCK_FAMILY` alone for unlinked geometry recipe settings such as floor count. When combined with `STOCK_LINKS`, only weather, layers and the triangle ceiling are allowed because the linked file already contains the authored geometry.

### Assemble an animated resident

Use the verified release index and the Blender asset libraries generated from that same index. The [resident recipes](residents.json) combine body fit, facial and age controls, layered garments, a hair or headwear choice and a socket attachment. All source names come from the corresponding release. Choose a first garment level when a detailed garment would consume too much of the figure budget. Each piece must also have the next two levels.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/character-library.py -- /path/to/releases /path/to/blender projects/geometry/steampunk/residents.json /path/to/new-residents
```

Open a character and select its controls object. In Object Properties, change the custom properties for height, frame, facial features, age and garment level (0, 1 or 2). The active action plays on the common armature. Choose the action in the Action Editor. The hand grip is included on the finger tracks. Choose a matching stance for held items. A walk authored for an empty hand can swing a sword through clothing.

Choose clip names in `motions`. The [selection code](../../../scripts/resident_motion.py) checks the fitted skeleton against each source family, imports selected actions, and gives the grip control of the matching finger channels. Each optional transition specifies two poses, their normalized phases, the frame count at 30 Hz and per-bone arc offsets in degrees. Edit the resulting full-body keys in Blender. Actions without a mask retain the whole body. Keep the transition parents in the selection. The Locksmith's hammer pose marks a placement intent. A consumer must supply the actual target and approve the handoff.

To inspect the fit, open Walk_Loop in Blender’s Action Editor and show pose markers. Each heel, ball or toe has paired `support.l.heel.0.down` and `.up` markers. An end before the start wraps past phase zero. The initial intervals use local sole height and velocity relative to moving ground. The median travel speed over sustained intervals estimates the stride. Adjust both the pose markers and the action’s `strideMeters` property when changing fit or gait. Save and reopen the .blend before exporting. A missing pair is rejected. Removing both markers removes the interval. Keep the scene’s motion selection, rig, source and socket identity together.

In the Workshop, select Walk_Loop and enable **Moving ground**. Each bar jumps to contact onset. **Peak drift** finds the greatest displacement of a marked point relative to the moving floor, in centimetres, over its own interval at 60 Hz. A brief pivot with no second sample has no measured drift. Use the source clip menu for strike, seat and fitted transition markers. Unmarked events and support remain unknown. Ground contact candidates need visual review, particularly at the heel-to-toe transfer.

The builder checks covered body regions, fitted joints, per-level triangle costs, control response, garment movement and hand attachment after reopening each file. A cap combined with a hairstyle that the cap excludes must fail. The level control changes garments only. Hit and hurt guides are bone-parented Blender empties, for inspection with overlays enabled. They carry no damage rules. The two example outfits use different coverage, clips and equipment. Garment clearance throughout every clip and game runtime export remain separate checks.

## Connect rooms and inspect the route

Use `STOCK_FAMILY=$PWD/projects/geometry/steampunk/quayside.json` with `build.ts` or `library.ts`. Build both the base ID and its `-inside` sibling. The outer envelope stays the same. A loft has exposed rafters, a rooms wing has separated storeys, and a cellar under the wing adds a return flight. An abandoned building starts with closed shutters. Only the enterable variant cuts through the front door. Check that the selected floor count fits the production triangle limit.

Use the saved families.json as STOCK_LINKS to preserve the layout. An optional STOCK_FAMILY alongside linked assemblies can change surface layers, weather and budget. Regenerate the linked source for width, depth or topology changes. Pack with the stock library tool, then build the Workshop with a finish-only profile. Select an interior at LOD 0. Choose a section to see the stairs, or use Enter and Next stop to follow the checked path. Close doors to suspend traversal. The shutter and door buttons move the full-detail vertices and associated contact overlays. Switching levels restores the authored state. Run `heavy --gpu bun test/stock-rooms.browser.ts /work/Workshop.html` on a workshop containing both examples.

## Assemble two canal streets

Start with the checked stock kit containing the quayside houses. Edit waterfront.json to choose the pool for each lot, bridge, street furniture, promenade width and gap. Keep a single ID in a pool to fix a landmark. Set the focus to a stock part with a checked distance chain. From the Studio checkout, with the producer paths configured, run the following commands.

```sh
geo=projects/geometry
recipe=$geo/steampunk
producer=$GEOMETRY_ASSET_TOOLING/scripts
bun "$producer/stock-district.ts" /work/kit /work/block "$recipe/waterfront.json"
bun "$producer/stock-walk.ts" /work/kit /work/block/layout.json
bun "$geo/stock-workshop.ts" /work/kit "$recipe/canal.json" /work/Workshop.html /work/block
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/waterfront.py -- /work/block/layout.json /work/sources.json /work/Canal.blend Quay Overview Crossing
```

The Workshop accepts multiple block directories with distinct seeds after the HTML path. Choose a seed to inspect a single block. Jump to a door or the bridge, step along its route, and use Fit to return. Surface editing applies to individual assemblies. Repack the kit and block to refresh district materials. The browser check expects seeds 71 and 92 with the supplied lot choices.

Copy waterfront-sources.json to /work/sources.json and adjust paths relative to that file before the Blender step. The first collection tagged with each stock key wins. Put the revised houses first. Keep the output separate from the input libraries. Include resident and habitat records for the optional Blender dressing. Remove either array to omit it. The saved file contains local collection instances, packed textures and the plan on the scene. Select a collection in the Outliner to edit a shared source. The three trailing camera names are optional.

For matched Worldgen flights, build the viewer separately, set WORLDGEN_VIEWER and WORLDGEN_KIT_ROOT and pass a cases file with seed, world and light for each run. Each capture takes the machine GPU lock.

```sh
bun projects/geometry/steampunk/review.ts /work/kit /work/flights /work/seeds.json projects/geometry/steampunk/waterfront.json
heavy --gpu bun test/stock-district.browser.ts /work/Workshop.html
```

The Worldgen review stages two copies of the block around its adaptive focus. The terrain, lighting and camera differ from the Blender scene. Static blocks use full-detail meshes. Each batch trades per-object culling for fewer draws. Check both frame times and submitted triangles before choosing a cell size.

## Inspect a mechanism

Pack the Workshop with the usual kit. **Gear drive** and **Hinged door** appear alongside the source assemblies when their stock parts are available. Choose the tooth counts at the top. Changing the driver speed, reversing playback and seeking all sample the same crank. One loop ends when both wheels return to their starting rotation. The valve oscillates within its travel limit. The piston follows a fixed-length rod. For the door, try **Mirror hinge** and follow the handle coordinates in metres.

[Mechanisms](mechanisms.json) supplies the stock keys, axes, pitch, source diameters, ratios by tooth count, hinge pivot and handle point in Y-up metres. To add another pair, list its cog geometry and pair of tooth counts. Use the same rectangular tooth recipe as `fittings.ts`. The preview refits tooth corners for clearance while retaining the UVs and vertex count. Door leaf materials must be distinct from the fixed surround, threshold and cap. The preview fits a smaller leaf inside the frame. Only the diagnostic copies move. The standalone Door and Gears assemblies retain their original meshes and collision data. No automatic doorway is added to a building.

```sh
bun test test/stock-mechanisms.test.ts
bun test/stock-mechanisms.integration.ts /work/kit
heavy --gpu bun test/stock-mechanisms.browser.ts /work/Workshop.html
```

## Export animated characters and wind inputs

For a Workshop with habitats, fetch the wind shader with `bun run producers render-engine` or set GEOMETRY_RENDER_ENGINE to a matching checkout. Put the generated Blender files under /work/models/residents and /work/models/habitats. Use a fresh destination. The first step exports every displayed level, leaving the original Blender files intact. The second checks GLB hashes and glTF conformance before embedding the assets in the offline Workshop.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 \
  --python scripts/stock-runtime.py -- /work/models /work/motion
STOCK_RUNTIME=/work/motion bun projects/geometry/stock-workshop.ts /work/kit projects/geometry/steampunk/canal.json /work/Workshop.html
bun test/stock-resources.integration.ts /work/Workshop.html /work/motion
heavy --gpu bun test/stock-motion.browser.ts /work/Workshop.html
```

The packer stores identical GLB regions once across levels and models. The integration check reconstructs every level, compares all bytes with the original GLB and checks the exported role data, including its event times. Continue using the ordinary GLBs from /work/motion in other engines. Sharing saves package space. Each active model still needs its decoded textures and tracks.

The [resident presets](residents.json) and [habitats](../../foliage/habitats.json) exercise both paths. Each resident level bakes the selected body shape and retains the 65 joint skin and the selected motion clips. The detail switch changes clothing. Use the complete node transform on contact empties, including parent scale. Hurt spheres use extras.radius in local metres. The hit guide is a box with local half extents of one. Its node scale carries the blade dimensions. These are sensor guides. Damage and active frames remain game decisions.

The plant GLBs keep repeated nodes linked to the same mesh. They contain the vegetation, without the sample terrain. The [wind adapter](../stock-wind.ts) packs _BEND, _FLUTTER and _GUST_PHASE into normalized _WIND. Both shaded and shadow passes use the pinned three-lighting shader. It computes the phase at each plant origin and bends in world space. Keep the local origin at ground level. Full-height plants above three metres use the tree response and smaller ones use the grass response. Reduced levels share the first response. The culling sphere includes space for gusts and disturbances. Distant card weights use height when the source has empty wind channels. Identical low and card files share a single level. Always inspect the pose and shading of new inputs in the target renderer.

### Inspect a moment in the Workshop

Select a resident or habitat. Play advances from elapsed seconds. Pause holds the pose. Choose a speed from 0.25× through 2× and toggle Reverse independently. Hiding the tab pauses playback until you press Play again.

Drag the scrubber or enter seconds and press Enter. Escape discards an edit. The two step buttons move by 1/60 s regardless of source key spacing or playback rate. Restart pauses at zero. End holds the last clip pose, then Play resumes looping. Selecting another clip starts it at zero.

Use Wind direction to turn the breeze in the XZ plane. Zero points along positive X. Disturb plants adds a one-second impulse near the centre of the patch. When paused it jumps 0.3 seconds into the disturbance. Replay by scrubbing through that time. The wind scrubber covers ten seconds at a time. Only the displayed range wraps. Use the seconds field to jump to another window, including negative times. Switch detail while playing or paused to inspect the same motion and camera with another mesh. On an unsuccessful switch, the previous level remains usable.

Run `bun test ./test/stock-playback.test.ts` for elapsed time, hitches and reverse playback. The browser check above also exercises actual pose sampling, the GPU wind uniforms, failed and overlapping level loads, keyboard editing and touch scrubbing.

### Compare live movement

Select **Canal watch → Live motion**. The example turns at 0.65 s, interrupts the walk with guard at 1.25 s and stops at 2.25 s. Both sides share an orbit camera, equipment, root motion and clock. Change the baseline, fade time or garment detail at any frame. **Clip inspection** returns to the previous raw pose and camera.

On the metre grid, drag the gold ring or enter X and Z and press **Walk**. Facing is in degrees from +Z toward +X. Clear it for automatic turning. **Record** starts at rest at the origin. Steer, change speed, guard or stop, then **Finish** and **Replay**. Acting from a paused frame replaces later inputs. **Save take** exports up to 30 seconds and 512 timestamped inputs with the comparison and measurements. **Open take** replays just the inputs on the selected resident and ground. Choose the matching ground first. Try the same take on the Locksmith and select the right hand instead of the unavailable blade.

Select a joint, socket or guide to follow its world position. During recording the trail samples display frames. Finished takes measure at 60 Hz. Each peak button jumps to the end of the largest displacement between consecutive samples. The guard step runs from just before the first guard input to one frame after it. The saved guard peak covers up to 0.4 seconds from that input. Guard blend measures time to full clip weight. A dash means that the take never reached full weight or had no guard. These are preview inputs and visual measurements. Games own movement acceptance, collision response, damage and guard timing.

Choose a district entrance under **Ground** for a fixed exterior-to-interior path. This uses the same ground-floor points as the producer's crossing check. Run that check separately for collision evidence. The district preview has no live collision controller.

Pack the example with the verified release library, runtime models and two district folders. Set PLAYWRIGHT_MODULE to the installed Playwright module if needed.

```sh
STOCK_LIBRARY=/work/releases STOCK_RUNTIME=/work/motion bun projects/geometry/stock-workshop.ts \
  /work/kit projects/geometry/steampunk/canal.json /work/Workshop.html /work/seed-71 /work/seed-92
bun run typecheck
bun test test/stock-trace.test.ts test/stock-support.test.ts
heavy --gpu bun test/stock-support.browser.ts /work/Workshop.html
heavy --gpu bun test/stock-live.browser.ts /work/Workshop.html
bun .producers/asset-tooling/scripts/stock-walk.ts /work/kit /work/seed-71/layout.json
bun .producers/asset-tooling/scripts/stock-walk.ts /work/kit /work/seed-92/layout.json
```

Enable **Fitted movement** to compare the baseline on the left with travel-driven movement on the right, or turn off split view for just the fitted side. Each supported walk advances by accepted distance divided by the fitted stride. Steering eases into a turn. Use a fixed facing for lateral or backward steps. Increasing speed past twice the fitted walk speed selects a run where available. **Land** uses the actual landing clip when present. The watch has keyed guard entry and exit. It takes 300 ms to reach the guard pose even with a shorter requested fade.

Try stopping 80 ms after the guard input. The blade should slow from the partial entry and return to idle. Only a completed entry needs the keyed exit. Run `bun test/stock-guard.integration.ts "$STOCK_RUNTIME"` to compare cuts, three fades and the fitted transition across a full cycle of walk phases. The check uses the sword and body guides on the exported resident.

On the grid choose Level, Slope, Steps, Ledge or Moving deck. These are inspection surfaces. Lift, a missing or split surface and unreachable targets release support. The label shows active contacts. Export a take for the release reasons, unmarked frame count and peak drift within each uninterrupted lock. The step test has deliberately discontinuous surfaces. Trials that lose support can have fewer marked frames, so always read coverage with drift. Raw action inspection remains available for checking the original walk. The Studio solver currently corrects marked forward walk spans only.

```sh
bun test test/stock-travel.test.ts
heavy --gpu bun test/stock-travel.browser.ts /work/Workshop.html
```

### Fit a walk overlay or furniture contact

Use **Overlay on walk** on Sword_Idle or Carry_Hang_Walk_Loop. The upper joints come from the selected action. Walking still owns the hips and feet. In Blender, change the members of the corresponding Overlay bone collection, save and export again. Only sword ready and hanging carry accept masks. Keep members above spine_01. The guard keeps its authored orientation relative to the actor. Select an attack to return to full-body playback.

On the Locksmith, select Hammer_Set_Down and enable **Use furniture**. Seek to Place tool, then play through withdrawal, return and pickup. A cancelled pickup leaves the hammer on the table through the end of this take. Restarting resets the take. Try Moving surface, Block approach or a different height. A rejected interaction returns to idle. The same controls work with Sit_Chair_Enter, Sit_Chair_Loop and Sit_Chair_Exit. These actions are independent inspections. The seated tool remains in hand.

In [residents.json](residents.json), add overlay roots under the action name or specify a binding to a kit part and an optional named collision box. Use a seat action with social timing or a right-hand placement with a marker. Edit reachMeters and the action marker in Blender. Placement currently fits a hammer resting on its broad face on a horizontal surface. This preview uses authored distances and a manual blocked flag. It makes no navigation, collision or combat decisions.

Run the real pose check with the exported runtime directory and the stock kit directory, then check the packed Workshop in Chromium.

```sh
bun test/stock-contact.integration.ts /work/runtime /work/kit
heavy --gpu bun test/stock-support.browser.ts /work/Workshop.html
```

For another fitted resident, supply a matching entry in [residents.json](residents.json) or set STOCK_RESIDENTS to an alternate preset file. The packer reads the selected in-place clip descriptions from STOCK_LIBRARY and checks body, height, equipment socket and clip durations at each level. Without a matching preset or release library, the Workshop can still inspect GLBs. Live preview requires Idle_Loop, Walk_Loop and Sword_Idle. Without source descriptors it defaults to 1 m/s and looping playback.

## Edit surface and mesh techniques

Choose **Surface and mesh techniques** in the Geometry palette. To include three worked examples in an existing stock library, add `--techniques` after the output directory. With the pinned producers and Blender configured, run from Studio's root.

```sh
geo=projects/geometry/steampunk
heavy --gpu bun "$geo/library.ts" /tmp/linked --techniques
STOCK_LINKS=/tmp/linked/families.json heavy --gpu bun "$geo/build.ts" /tmp/treated service-panel copper-sleeve reed-blade
heavy --gpu bun test/stock-techniques.integration.ts
heavy --gpu bun test/stock-families.browser.ts
```

Open Assemblies.html, select the enamel panel and follow the two branches from Cut Stock. The solid collider keeps its back even when the visible panel sits flush against masonry. Inspect the sleeve for hard rims and a padded trim band, and the reed for a fixed base and flexible tip. Edit a Strength, save the library and point STOCK_LINKS to your saved file before rebuilding. Export the graph from a running Studio to edit it in Blender. Rebuild after changing surface strengths to refresh packed textures.

Add another entry in [techniques.ts](techniques.ts) with stock settings and an ordered sequence of groups. Enable the bounds branch only for a solid object. The examples share the normal graph compiler and build cache. See the [producer's node reference](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/stock-library.md#use-technique-nodes) for material and visibility constraints.

For the Workshop texture check, include the examples in the kit configuration with family `Techniques`. Set roles to `["collision"]` for the panel and sleeve and `[]` for the reed. Build with the same paint profile as the Workshop and pass the examples' models directory as the final argument to `test/stock-workshop.browser.ts`. The test compares decoded PNGs for the panel and sleeve with the active texture canvases and checks that the inspector identifies node overrides.

### Inspect a resident up close

Choose **Idle_Loop**, pause, click **Inspect face** and enable **Small movements**.
Scrub to 32% to close the lids. Aim behind the shoulders to release the head or
choose **Alternate sides** to scan. Compare the same phase at each garment level.
Only the closest level includes face shapes. Hand placement runs after the
breath and finger adjustments. Full-body attacks keep their original tracks.

For another resident using the same fitted head, list the desired subset of
`Blink` and `BrowRaise` in `correctives` in the resident recipe. Omit the list
to skip them. Rebuild the library, inspect the shape keys on the face, export
and repack. The lid fit uses the common eye mesh and the original heavy lid
sculpt. Check closure on each new head. Run `bun test/stock-support.browser.ts
/work/Workshop.html` and `bun test/stock-contact.integration.ts /work/motion
/work/kit` to check the face and both sides of the tool transfer.

### Check fitted travel

Select Live motion, enable Fitted movement and set Support to Moving deck.
Drag the destination ring. Both coordinates are local to the deck. Check
the same saved take on Level. The marker, boot anchors and the actor follow
translation and rotation together. Slope is ten degrees and the steps rise
15 cm. A foot that spans two treads releases. Read marked frames alongside
drift in the saved measurements, especially on stairs.

Hold facing at zero and steer along either X direction to strafe or towards
negative Z to back up. Try 1, 4 and 7 m/s forward. The available walk, jog
and run clips use fitted strides, so pace changes can differ between bodies.
The direction comes from the source displacement or the in-place backward
name. For another clip family, select a loop with a matching skeleton and
known travel direction, inspect its support markers in Blender and compare
its moving ground in the clip inspector. When neither ball plants at the
source pace the author estimates pace from the low forefoot samples.
Missing markers leave the source animation alone. Landing is a separate
action and requires Jump_Land. There is no dedicated sideways sprint.

Run `bun test/stock-travel.integration.ts /work/motion` on both stock
exports to check direction, acquired support, the rotating deck and an
11 metre position change. Run `bun test/stock-travel.browser.ts /work/Workshop.html`
to include the rendered slope, steps, ledge and guard transition.

### Approach a chair and reach for a handle

Choose Locksmith, Sit_Chair_Enter and Use furniture. Enable Walk in, sit and
leave. The half-stride approach and turn lead into the entry, seated loop,
exit and a step away. Scrub to 3 seconds. Adjust the height or shift the
chair. Interrupt before sitting reverses the action before contact. Block
exit holds the seated clip. Interruptions and clearance switches are replay
inputs, so changing one rebuilds the whole take at the current time.

The chair uses its seat collision box and the linked social clips. For
another fit, select the matching loop in the entry's `next` and name the
same loop in the exit's `startsFrom`. Use the same part for all three.
Supply the tool's optional `rest` with a pelvis-relative offset in metres
and a second grip in tool space for a horizontal handle along local Y.
The original socket owns the only copy. Check hand clearance on the lap
and the apron as well as marker distances.

Choose Door_Push and enable Use furniture. The camera moves around to
the actor's side. The working hand carries the tool while the free palm
reaches the fixed handle over the authored push interval. Toggle Mirror
door and try a small offset. For another door, associate the part with a
hinge in mechanisms.json and author its handle on the moving leaf. The
separate Hinged door inspection checks the sweep. The contact inspection
keeps it closed. Neither grants passage.

Run `bun test/stock-chair.integration.ts /work/motion /work/kit` and
`bun test/stock-contact.integration.ts /work/motion /work/kit` after
re-exporting. The checks include all garment levels, moving supports,
interruptions, both hinge sides and the return to the original socket.
