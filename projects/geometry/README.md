# Geometry workflow

Compose geometry from the groups in Asset Tooling's reviewed Geometry Nodes library. Each group is a node in the palette: its exposed inputs are inspector settings and input ports, and its geometry sockets are ports typed by the geometry kind the library declares for them (mesh, curve, points, instances or any). A port connects only to a port whose kind it accepts, so meshes, curves and point clouds reach only the groups that take them. Each node runs in the pinned Blender through Asset Tooling, and an unchanged node is reused from the producer's cache. Select a node to see its geometry in 3D and download it with its receipt.

Change Radius and Resolution directly on a node, toggle a boolean, or choose the starter geometry from its output menu. Resolution takes whole numbers. Connecting a value replaces the input control with a socket. Disconnect it to edit the saved default again.

Click the chevron beside Spiral to [collapse its five input rows](review/collapsed.png). Hover over the **5** or activate it to pick a specific input. The Curve output still connects directly. Expand Spiral to edit the same values again.

![Spiral with the five named inputs available on its collapsed header](review/sockets.png)

The bundled graph builds a spiral, sweeps it into a tube, cuts a block out of it, scatters points over what is left and places a small block on every point:

![The docked Nodes pane lists the Geometry Nodes library and world assets beside the graph](review/palette.png)

![Curve to Mesh opens with Radius, Resolution and Fill Caps above collapsed node details](review/inspector.png)

![The blocks placed on every scattered point in the viewer, with their downloads](review/instances.png)

| Node | What it does |
| --- | --- |
| **Spiral** | A spiral of two turns rising 3 m, its radius widening from 1.2 to 1.8 m, with 32 points per turn (65 points), as one poly curve. |
| **Curve to Mesh** | Sweeps a 0.25 m, 16-sided profile along the spiral, with capped ends. |
| **Cutter block** (Starter geometry) | A 2.3 × 1.6 × 2 m box that the spiral passes through once, with a `cut` material. |
| **Boolean Cut** | Removes the block's volume from the tube. The cut faces take the block's material. |
| **Scatter on Surface** | Scatters 10 points per m² (seed 3) over the cut tube. The output is a point cloud with each point's surface normal and instances on those points. |
| **Instance on Points** | Places the cutter block, scaled to 0.05, on every scattered point, upright. The outputs are the instances and the same instances realized into one mesh. |

No curve is committed: the spiral comes from the library.

## Where the nodes come from

Asset Tooling owns the library, Blender execution, the interchange format, the cache and the receipts ([geometry-nodes.md](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md)). When the project opens, it calls `listGeometryOperations()` to include the [world assets](#world-assets). Older producers expose only `listGeometryNodeGroups()`. Studio builds one template per supported group.

- Each input socket becomes an input port, and each value input also becomes an inspector field with the socket's default, limits and description. A value port's ID is the setting's path, such as `instance_scale` for *Instance Scale*. A connected value node therefore replaces the setting, and the Variations panel refuses to vary a connected setting.
- Each geometry port is typed by its socket's `geometryKind`, and its badge shows the kind (`geometry · curve`). A connection is allowed exactly when the producer's rule (`geometryKindAccepts`) accepts it: equal kinds, `any` on either side, or instances into a mesh input. A listing without kinds, from an Asset Tooling checkout before [moritzbrantner/asset-tooling#1109](https://github.com/moritzbrantner/asset-tooling/pull/1109), types every geometry port `any`. Value ports are numbers, booleans, number lists or text, and their badges show the socket type (`float`, `integer`, `vector`…). Geometry and values never connect to each other.
- The editor refuses an incompatible connection: a port's connection menu lists it as disabled with the reason, and dragging it adds no edge. Compilation refuses a saved graph with one before Blender runs, for `bake --workflow` as well as the local studio, and names both ports and their kinds.
- A material socket becomes a port of its own kind, with the badge `shader · material`. A material feeds a material input and nothing else, not even an `any` port. Set Material's material input is needed: a graph that leaves it open is refused before Blender runs. [Materials](#give-a-mesh-a-material-and-bake-it) shows a graph with one.
- A group that the producer marks unsupported (for example, one with an object socket) does not appear in the palette. A group whose sockets Studio cannot type, such as one with an unknown geometry kind, is left out as well. The editor lists each such group with the producer's diagnostics.
- Each new node records the library's identity (`$library`: id, version, SHA-256) and its group's own digest in its data. Opening a graph reports the groups whose digest changed since; a graph saved without them is compared by the whole library, which every new group changes.

![Boolean Cut's mesh output cannot feed Curve to Mesh's curve input; its connection menu says why](review/refused-connection.png)

Inputs the library has no group for, such as a cutter block, come in as **Starter geometry**: committed files in the producer's interchange (`fixtures/`, written by `fixtures/generate.ts` with the producer's own `serializeGeometrySidecar`). These are the same kind of inputs Asset Tooling's tests feed in. Its port is `any`, because its kind depends on the file chosen: the arch is a curve and the block is a mesh. Compilation checks the chosen file's kind against every input it feeds. **Number**, **Integer**, **Boolean**, **Vector**, **Colour** and **Text** nodes supply one value to any number of group inputs.

## Build and inspect

[Set up Studio and its pinned producers](../../README.md#set-up). You also need the Blender release pinned in Asset Tooling's `adapters/blender/release.json` (5.3.0; `bun scripts/install-blender.ts <dir>` in `.producers/asset-tooling` installs it). Another Asset Tooling checkout must include [moritzbrantner/asset-tooling#1109](https://github.com/moritzbrantner/asset-tooling/pull/1109) (geometry kinds, the Spiral, Points to Curve and Instance on Points groups and sidecar v2).

```sh
ASSET_TOOLING_BLENDER=/path/to/blender-5.3.0-linux-x64/blender bun src/cli.ts studio --project projects/geometry/project.ts \
  --out ../artifacts/geometry --port 4786
```

Open the printed address. Look under *Geometry Nodes library* in the **Nodes** pane. If the pane is hidden, choose **Show Node palette**. Select a node to edit its inputs, **Apply**, then **Run workflow**. The run events list what each geometry input received and whether each group was a **cache hit** or ran in Blender. After a run, select a node and choose **Inspect the selected node in 3D** to open the viewer on it. Meshes and instances are drawn from the GLB, curves as lines and point clouds as dots. A curve is drawn as the polyline Blender evaluated, which the producer's `geometry-nodes-sidecar-v2` carries in `curves.evaluated`, so a smooth Points to Curve (a NURBS) is drawn as the curve that Curve to Mesh sweeps. A v1 sidecar, such as the committed arch or an older run, has no evaluated polyline: its Catmull-Rom, Bezier and poly curves are evaluated as Blender evaluates them, and a NURBS is drawn as its dashed control polygon. The viewer offers each output's GLB and sidecar, the producer's `geometry-nodes.receipt.json` and the underlying generation receipt for download.

A run's steps share one Blender, which ends with the run. The first time a group runs with a given cache, it also runs in a Blender of its own and the two results are compared, so that run takes longer. A group whose results differ keeps running separately, and the run events say why. `ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/warm.integration.ts` compares a shared run's files with separate ones and counts the Blender starts.

The producer's generation cache is kept in `out/.geometry-cache` (or `--producer-cache`). A run saves these files under `out/runs/<id>`:

- `outputs/NN-<node>.<socket>.glb` and `.geometry.json` for every output, and each group node's two receipts.
- `geometry.json`: each node's request as sent (values and geometry by file), its cache status and key, its outputs with their digests and summaries, the library identity, the Blender version, the Asset Tooling checkout and revision, and any library notices.
- `explore.html`, `workflow.json`, `workflow.html` and `workflow.receipt.json`. The receipt holds the SHA-256 of every file, and the run is verified when it is restored.

## Preview a node while you edit

In the local Studio choose **Split**, then select a node. Use **Preview** to work on its parameters beside a larger model. Return to **Graph** to close the preview. The downloadable HTML editor works offline and needs the local Studio for Blender previews. The pane beside the graph shows what the node makes: meshes shaded, curves as lines and points as dots, as the run's inspector draws them. Under the picture it names the node, says what its group does, lists the output (vertices, triangles, points, curves) and says what ran and how long it took.

The selection bar recalls the most recent matching thumbnail, visible mesh triangle count including instances, and time for that node or a cache hit. Changes to upstream inputs invalidate it. Studio keeps up to twelve previews in memory. Selecting a thumbnail reopens the large view.

Use the inspector for XYZ vectors, RGBA values and stock finish swatches. Click **Apply** to commit. The swatch represents the base colour before surface treatments. The adapter reads the stock palette from the configured producer. Without a matching palette you can still enter the numeric finish. To add another typed control, assign its renderer in [the catalog](catalog.ts) and register it in [node fields](../../src/node-fields.tsx). Keep the original value type so saved graphs still replay.

![A Town House in the preview pane with Windows at 0.2: few windows](review/preview-windows-0.2.png)

![The same house from the same camera with Windows at 1: a window in every bay](review/preview-windows-1.png)

- **It follows your edits.** Commit a value on the node or in the inspector, tick a checkbox, choose from a menu or change a wire, and the picture is made again. Only the previewed node and the nodes it reads from are computed. A node whose values and input files are unchanged is not computed again, so a change to the last node of a chain runs one node and a change to the first runs them all.
- **Pin** keeps the node in view while you select and edit another. Pin the last node of a chain, change the first, and you see the result downstream.
- **The camera stays** where you put it between updates. **Fit** frames the geometry again.
- **The first preview of a group builds its nodes**, and the pane says so: `Building Town House's nodes, about 32 s the first time`. The number is what the last build took on your machine. After that a change takes a moment, until Studio is restarted or the library's files are edited.
- **A node that cannot be made** says why, with the producer's message, and the picture stays on the last geometry that worked.
- **Closed, the pane computes nothing.**

A preview is not a run. It is kept under `out/previews/`, outside `out/runs/`, without receipts, and the producer adds nothing to its cache for it. It has no run ID, so it cannot be restored, downloaded with a receipt or published. **Run workflow** is unchanged and makes the verified output. For the same graph, a preview's files have the bytes of the run's (see [Tests](#tests)).

A mesh operation or a world asset has no nodes to keep. In a preview it runs as an ordinary step, through the producer's cache, and the pane says so.

Seconds from committing a value to the new picture, in Chromium with software rendering, on a shared 16-core machine at load 30 to 50, Blender 5.3.0, 2026-12-25. Before the preview, changing a value on a Town House and running the workflow took 41 and 52 s.

| Change | Seconds | Ran | Reused |
| --- | --- | --- | --- |
| Town House, the first preview (builds its nodes) | 53.2 | 1 | 0 |
| Town House, `Windows` 0.2, then 1 | 0.61, 0.68 | 1 | 0 |
| Town House, `Wide Windows` 0, then 1 | 0.60, 0.50 | 1 | 0 |
| The starter chain of five groups, pinned on the last: the first preview | 2.0 | 5 | 0 |
| The chain: a value on the first node | 0.98 | 5 | 0 |
| The chain: a value on the last node | 1.27 | 1 | 4 |
| The chain: select a node already made | 0.37 | 0 | 2 |

About 0.5 s of each is the browser: the pane waits 0.12 s for further edits, loads the files and draws them without a graphics card here. The producer's own time for a later Town House is 0.1 s. A node that reads a house-sized mesh spends 0.5 to 0.8 s reading it ([asset-tooling#1452](https://github.com/moritzbrantner/asset-tooling/issues/1452)).

The preview needs an Asset Tooling checkout with the preview session ([asset-tooling#1454](https://github.com/moritzbrantner/asset-tooling/pull/1454), `b83ebc1e` or later). The revision pinned in `producers.json` has it. With an older checkout, named with `--asset-tooling`, the editor offers no preview.

There is no switch on the node itself yet: Workflow Editor's workbench gives a project the inspector, the palette entry and the document and selection changes, and no place to draw on a node.

## Changed interfaces

The library changes. When a saved graph is opened or run, every group node's saved ports are compared with the group's current interface:

- An added, removed or retyped socket, a socket whose geometry kind changed, a removed group or a group that became unsupported is an error. The editor shows it when the file is opened, and the run is refused. The message names the node and each change, and lists the saved values. The file is not changed. Replace the node from the palette to adopt the new interface.
- If only the library's digest or version differs, the graph runs. Each affected node gets a notice in the editor, the run events and `geometry.json`, because the same interface may now build different geometry.
- A graph saved before geometry ports had kinds is not an interface change. When it is opened or run, each untyped geometry port takes the kind of the same socket in the library, and each node with such ports gets a notice that names their kinds. Save it from the editor to keep the typed ports. A connection that the kinds do not allow is then refused, as in any other graph: for example, the cutter block wired into Curve to Mesh's curve input, which Blender used to pass through without sweeping anything.

## Change a node over to another group

When a group of ours takes over from an external tool, or a group's interface changed, replace the node in the saved file:

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/landforms.workflow.json infinigen-mountain Terrain \
  seed=42 width=30 depth=30 height=8 --id terrain
```

The node becomes the named group as the palette adds it today, with its current ports, defaults and library record. Settings you name go on top, everything else takes the group's defaults. The node keeps its place, its label if you had chosen one, and its ID unless `--id` gives another. A connection stays on the port with the same ID. Name the new port with `--port old=new` where the IDs differ. The file is written only if nothing would be lost: a setting the group does not have, a connection without a port or one that the kinds refuse stops it with a message. The result must compile like any saved graph.

A group with more settings makes a taller node, by 26 px a setting. The nodes it would then cover move down by the height it gained, and so do the nodes those would cover in turn. Each keeps its distance to the node above it, and the command names each with its new place:

```text
projects/geometry/limestone-cliffs.workflow.json: terrain is now Cliff
Boulder (boulder) moved down by 182 px to y 487: Cliff (terrain) grew by 182 px and would have covered it.
```

Nothing else moves: not the nodes beside it, as in `landforms`, and not a node the old one lay over already. A longer label can make a node wider, up to 310 px. A neighbour it then reaches from the side is named and stays, for you to move in the editor. To lay out a whole graph anew, use the editor's **Arrange all**. The node's box is computed in [place.ts](place.ts) with Workflow Editor's numbers. `bun test ./test/replace-node.test.ts` checks it and the moves on the cliff graph as it was before Cliff, without Blender.

When only the library moved on and a node shows a notice, replace it by its own group with `--keep`. It keeps every setting and takes today's library record:

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/baked-cliffs.workflow.json baked "Bake Maps" --keep
```

An external tool's node is replaced only after our group meets every limit of Asset Tooling's [oracle parity](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/oracle-parity.md) and old and new were looked at side by side. Terrain replaced the A.N.T. mountain and Boulder the tool's boulder this way:

| Old above, new below | |
| --- | --- |
| ![The mountain, with the cliff and river beside it](review/changeover-landforms.jpg) | ![The boulder of the hamlet and the stones of the two rock fields](review/changeover-boulders.jpg) |
| ![Woodland on the mountain and on Terrain](review/changeover-woodland.jpg) | ![Limestone cliffs with the tool's stones and with Boulder's](review/changeover-limestone-cliffs.jpg) |

Cliff and Mesa replaced the Infinigen cliff and mesa in Landforms, Badlands, Limestone cliffs, Mesa scree and Baked cliffs, and River, Canyon and Volcano replaced the Infinigen riverbed in Landforms and the canyon and volcano in Badlands. Both graphs now run on our own library alone.

An Infinigen landform takes **Resolution**, the points along a side of its square sheet. Our sheet groups take **Depth** and **Detail**, the metres between points. The same sheet is `depth = width` and `detail = width / (resolution - 1)`: 30 m with 64 points is a detail of 0.4762, 36 m with 112 points 0.3243. The group rounds to whole points, so four digits are enough. Seed, Width and Height carry over, and the remaining settings keep the group's defaults, which are the tool's own parameters.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/limestone-cliffs.workflow.json terrain Cliff \
  seed=42 width=36 depth=36 height=15 detail=0.3243
```

The same seed gives another cliff of the same kind, not the same one, so stones scattered on it land elsewhere. A node keeps its ID unless `--id` gives another. The ID names the node's files in a run and is its key in the run's `manifest.json`, so whatever reads a run by key has to follow a rename: search the consumers for the old ID first. In Landforms and Badlands the nodes are `cliff`, `river`, `canyon`, `mesa` and `volcano`. The cliff and the mesa kept `infinigen-cliff` and `infinigen-mesa` at first and were renamed when River, Canyon and Volcano took over. No other repository named any of the five.

| Old above, new below | |
| --- | --- |
| ![Landforms: cliff, mountain and riverbed](review/changeover-cliff-landforms.jpg) | ![Badlands: canyon, mesa and volcano](review/changeover-mesa-badlands.jpg) |
| ![The rock field of Limestone cliffs](review/changeover-cliff-rock-field.jpg) | ![The rock field of Mesa scree](review/changeover-mesa-rock-field.jpg) |
| ![Baked cliffs: the rock field, the reduced mesh and the baked mesh](review/changeover-cliff-baked.jpg) | |

River, Canyon and Volcano are sheets like Cliff and Mesa and take the same Depth and Detail. Where the tool's meshes had one colour, each has two material slots: *River Bank* and *River Bed* for the ground under Bed Level, *Canyon Wall* and *Canyon Floor*, *Volcano Rock* and *Volcano Lava* in the broadest cracks.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/landforms.workflow.json infinigen-river River \
  seed=42 width=30 depth=30 height=8 detail=0.4762 --id river
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/badlands.workflow.json infinigen-canyon Canyon \
  seed=42 width=30 depth=30 height=8 detail=0.4762 --id canyon
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/badlands.workflow.json infinigen-volcano Volcano \
  seed=42 width=30 depth=30 height=8 detail=0.4762 --id volcano
```

| Old above, new below | |
| --- | --- |
| ![Landforms: cliff, mountain and river](review/changeover-river-landforms.jpg) | ![The river of Landforms alone](review/changeover-river-close.jpg) |
| ![Badlands: canyon, mesa and volcano](review/changeover-canyon-volcano-badlands.jpg) | ![The canyon of Badlands alone](review/changeover-canyon-close.jpg) |
| ![The volcano of Badlands alone](review/changeover-volcano-close.jpg) | |

The volcano differs most from the tool's: a broader mound with lava in its cracks, where the tool's is a crumpled peak with a gash. Both meet the same limits.

Table, Sofa and Plant replaced the Infinigen table, sofa and plant in Garden, and Plant replaced the Infinigen plant in Groundcover and Woodland. Each takes the settings the tool's node had under the same names: Seed, and Scale for the sofa and the plant, Length, Depth and Height for the table, Leaves for the plant. Everything else keeps the group's defaults, which leave to the seed what Infinigen draws. The seed is ours, not Infinigen's, so the same number gives another piece of the same kind: at 42 a sofa of 1.02 × 0.90 m with angular arms where the tool's was 0.95 × 0.98 m with square ones, and a plant about two thirds as wide and as high as the tool's.

Four settings were chosen:

- **Base** is 1 on the table. At seed 42 Table draws a pedestal where Infinigen drew four splayed legs, and Base 1 is four legs at any seed.
- **Subdivision** stays 0 on the sofa: the mesh of flat faces that Infinigen hands over, which is what the tool's node gave. 2 rounds it for sixteen times the triangles.
- **Detail** stays 1 and **Foot on Ground** on for the plants. Detail 1 builds a leaf as Infinigen does, so a plant keeps its triangle count (5,684 against 5,780 with 12 leaves). With Foot on Ground the stem stands on the ground over the origin. The tool's plant had the middle of its bounding box there and its stem up to 10 cm to the side, lifted off the ground where a leaf hung lower. A scattered plant now stands on the terrain by its stem.
- **Scale** is 1.5 on Groundcover's plant and 3 on Woodland's, where the tool's had 1 and 1.85. At the tool's scale our plant covers about two fifths of the ground the tool's did. At these two the ground is covered as it was, seen from above: 13.4 % of Groundcover's patch against 14.8 %, and 62.6 % of Woodland's ground against 61.3 %, a closed carpet again. Garden's plant keeps Scale 1.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-table Table \
  seed=42 length=1.6 depth=0.9 height=0.75 base=1
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-sofa Sofa seed=42 scale=1
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-plant Plant seed=42 scale=1 leaves=12
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/groundcover.workflow.json infinigen-plant Plant \
  seed=42 scale=1.5 leaves=7 --id plant
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/woodland.workflow.json infinigen-plant Plant \
  seed=42 scale=3 leaves=9 --id plant
```

Garden's nodes keep their six IDs, `infinigen-table`, `-chair`, `-bench`, `-sofa`, `-plant` and `-flower`, although every group is ours. Worldgen builds its interior kit from a Garden run baked with `--lods` and reads the six pieces by those keys (`apps/web-three/scripts/interior-kit.ts`, `Furnishing` in `crates/worldgen-core/src/interiors.rs` and the kit's collision recipe). Rename them in both repositories together. In Groundcover and Woodland the node is `plant`. Only this repository read the old ID there: `test/world-assets.integration.ts` and the foliage project's [woodland graph](../foliage/woodland.workflow.json), which opens a Woodland run by its node IDs.

A node with more settings is taller, by 26 px a setting. Table has 22, Chair 33 and Bench 38, so Garden's lower row moved down from y 510 to 1130 to stay clear of them.

| Old above, new below | |
| --- | --- |
| ![Garden: table, chair, bench, plant, flower and sofa](review/changeover-garden.jpg) | ![The table of Garden alone](review/changeover-garden-table-close.jpg) |
| ![The sofa of Garden alone](review/changeover-garden-sofa-close.jpg) | ![The plant of Garden alone](review/changeover-garden-plant-close.jpg) |
| ![Groundcover: the plants on their patch of Terrain](review/changeover-groundcover.jpg) | ![Woodland: the understory without the trees](review/changeover-woodland-understory.jpg) |
| ![Woodland: trees and understory](review/changeover-woodland-plants.jpg) | |

The plants stand at the same points as before, and at their Scale they cover the ground as the tool's did. A larger plant reaches further over rising ground, so its leaf tips dip deeper into it: 12 cm at most in Groundcover and 16 cm in Woodland, where the tool's dipped 9 and 6 cm. For a thinner or denser cover, change Scale on the plant or Density on the scatter.

Tree replaced MTree in Woodland as `tree`. It takes the settings MTree had: seed 37, 6 m high, 3.4 branches to the metre of 3.8 m, seven leaves on each point. **Trunk Radius** 0.186 and **Twig Density** 1.45 are what MTree's node works out from those. **Twig Length** 0.34 is its share too, and fills the crown, which at Tree's default of 0.25 was open between the branches. The trees stand where they stood, with a trunk as high and as thick, and other limbs: the same seed grows another tree in our group. It has 23,016 triangles against 36,886.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/woodland.workflow.json mtree Tree \
  seed=37 height=6 trunk_radius=0.186 density=3.4 branch_length=3.8 twig_density=1.45 twig_length=0.34 leaves_per_point=7 --id tree
```

Tree gives its wood and its leaves as two meshes, where MTree gave one. **Tree trunks** (`grove`) scatters the wood, and the new node **Tree crowns** (`crowns`, Instance on Points) puts the leaves on the trunks' Points, so one seed still moves whole trees. **Dress Leaves** (`leaves`) stands between the two and puts a sprig of hornbeam on every card. Set its **Leaf** to 1 for oak. The step gives a card its picture's proportions, so Tree keeps the settings above.

![Woodland with MTree above, with Tree and Dress Leaves below](review/changeover-woodland-tree.jpg)

![The same trees from near: MTree, Tree's plain cards, Tree with Dress Leaves](review/woodland-leaves.jpg)

Hamlet's tree changed over too, with the settings MTree had there: seed 42, 8 m high, 2 branches to the metre of 3 m, four leaves on each point. **Tree** (`grown`) feeds **Dress Leaves** (`leaves`) with oak, and **Join Plant** (`tree`) puts wood and leaves into one mesh. Hamlet is opened in Worldgen piece by piece, each laid out by itself, so its tree has to be one. What Dress Leaves and Join Plant take lives on in what they make and is no piece of the run's kit. The piece is called `tree` now, where it was `mtree`. It has 12,088 triangles against 17,446.

![Hamlet with MTree above, with Tree, oak leaves and Join Plant below](review/changeover-hamlet-tree.jpg)

Chair replaced the Infinigen chair in Garden the same way, with its seed and scale and under its old ID `infinigen-chair`. **Back** is 1, slats under a rail at any seed, because the tool's chair had slats. Left to the seed (0), seed 42 draws a panel back. The seed still draws the slats themselves: five round ones under a narrow rail, where Infinigen drew two flat ones under a broad rail. Subdivision stays 0 and Rounded on, which is the mesh Infinigen hands over.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-chair Chair seed=42 scale=1 back=1
```

| Old above, new below | |
| --- | --- |
| ![Garden with its chair changed over](review/changeover-garden-chair.jpg) | ![The chair of Garden alone](review/changeover-garden-chair-close.jpg) |

Bench replaced the Infinigen bench in Garden under its old ID `infinigen-bench`, with its seed and scale. Two settings match the tool's bench, which had two flat slats under a rail on four legs: **Back** is 1, slats under a rail, and **Slat Shape** 2, square. Left to the seed, seed 42 draws a panel back, and round slats when Back alone is set: 5,132 triangles against 3,148 with square ones. Base stays with the seed, which draws four legs. The seed draws the slats' number and the rail: eight slats under a rail of 40 mm, where the tool's bench had two under one of 103 mm. The bench needs Asset Tooling `c7f094b8` or later, where nothing a seat stands on comes up through it ([asset-tooling#1424](https://github.com/moritzbrantner/asset-tooling/pull/1424)): Chair got **Legs Under Seat** there, and its legs in Garden end 2 mm lower.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-bench Bench \
  seed=42 scale=1 back=1 slat_shape=2
```

| Old above, new below | |
| --- | --- |
| ![Garden with its bench changed over](review/changeover-garden-bench.jpg) | ![The bench of Garden alone](review/changeover-garden-bench-close.jpg) |

![From the left: the tool's bench, Bench as the seed draws it, with Back 1, and with Back 1 and Slat Shape 2](review/changeover-garden-bench-alternatives.jpg)

Flower replaced the Infinigen flower in Garden under its old ID `infinigen-flower`, with its scale and **Seed 15**, not the 42 of the other pieces. At 42 Flower draws a flat, open flower, 0.155 × 0.155 × 0.020 m, where the tool's was 0.194 × 0.187 × 0.094 m, and Worldgen fits each piece to an envelope of its own, so a flat flower would be stretched many times in height. Of the seeds 1 to 48, seed 15 comes nearest the tool's flower: 0.199 × 0.187 × 0.092 m and 5,632 triangles against 5,392. Its petals are broader than the tool's and stand as a cup. Seed 29 has the tool's narrow petals and is a sixth lower (0.182 × 0.175 × 0.078 m); Petal Width 0.3 narrows seed 15's petals without changing its size. Steeper petal angles at seed 42 come no nearer than 0.136 × 0.151 × 0.057 m.

```sh
ASSET_TOOLING_BLENDER=… bun scripts/replace-node.ts projects/geometry/garden.workflow.json infinigen-flower Flower seed=15 scale=1
```

| Old above, new below | |
| --- | --- |
| ![Garden with its flower changed over](review/changeover-garden-flower.jpg) | ![The flower of Garden alone](review/changeover-garden-flower-close.jpg) |

![From the left: the tool's flower, Flower at seed 42, 15, 33 and 29, and at seed 42 with an Outer Angle of 60](review/changeover-garden-flower-alternatives.jpg)

All six pieces of Garden are now our own groups, and the graph runs on the Geometry Nodes library alone, without the outside tools. A Garden run with `--lods` needs Asset Tooling `3824baaf` or later: until then `scripts/studio-lods.ts` gave a piece the limits for foliage only when its group was called `Infinigen Plant` or `Infinigen Flower`, and at the limits for solid pieces the third level of Flower missed ([asset-tooling#1410](https://github.com/moritzbrantner/asset-tooling/issues/1410)). Plant and Flower now both take the foliage limits, so the plant's levels keep a few more triangles than they did as a solid piece (1,409 against 1,307 at `lod2`).

Every command and test takes its producer from `--asset-tooling`, or from `GEOMETRY_ASSET_TOOLING` when that is not given, and from the pinned `.producers/asset-tooling` otherwise.

## Write a graph from a list

A graph of many nodes is quicker to write as a list than to click together, and can be written again when the library's groups change. [`house.list.json`](house.list.json) is the list of [House](#a-house-from-its-parts):

```sh
ASSET_TOOLING_BLENDER=… bun scripts/new-graph.ts projects/geometry/house.list.json projects/geometry/house.workflow.json
```

A list names its nodes, each with an `id`, its `group`, its place (`x`, `y`), a `label` where it differs from the group's name and the `settings` that differ from the group's defaults, and its `connections`, each from `"node.output"` to `"node.input"`. Every node is made as the palette adds it today, with the group's current ports, defaults and library record. The graph must compile before it is written, so a setting outside its limits, a port that does not exist or a connection the kinds do not allow stops it with the name of what is wrong. The saved graph is what runs; the list is only how it was written.

## Replay

```sh
ASSET_TOOLING_BLENDER=… bun src/cli.ts bake --project projects/geometry/project.ts --workflow /path/to/geometry.workflow.json \
  --out ../artifacts/geometry
ASSET_TOOLING_BLENDER=… bun src/cli.ts bake --project projects/geometry/project.ts \
  --out ../artifacts/geometry --vary scatter.seed=1..4
```

## Limits

- The editor cannot type a Starter geometry port by the file chosen, so it offers that port to every geometry input. Compilation refuses a starter whose file does not fit, before Blender runs.
- An `any` output (none in the library today) is accepted by every input and checked by the producer when it runs.
- Cancelling a run stops it between nodes. A Blender step that has started runs to completion.
- Only the reviewed library's groups can run. Local `.blend` files are out of scope.

## Tests

`bun test projects/geometry/catalog.test.ts projects/geometry/sidecar.test.ts projects/geometry/viewer.test.ts` covers the templates built from a real listing (`listing-fixture.json`, from the native library on Blender 5.3.0), unsupported groups, port types by geometry kind and the accept rule on every pair of kinds, connection checks including starter files, the typing of a graph saved before kinds (`fixtures/untyped.workflow.json`, the previous starter workflow), drift review, request building, the sidecar reading the viewer draws from (v1 checked against points evaluated by Blender 5.3.0, v2's evaluated polylines) and the viewer's embedded data. These tests need neither the producer nor Blender, and they run in the hosted job.

`bun test projects/geometry/preview.test.ts test/preview-logic.test.ts` covers the preview without a producer: which nodes a preview takes and in which order, that a change to the last node of the chain runs one node and a change to the first runs all five, that a node runs again when the content of its input changes and only then, that an edited library module makes its groups run again, and when the pane asks again (not for a moved or renamed node, or an edit after the node or on another branch). `test/server.test.ts` covers the endpoint with a small independent project: the stream, the files outside `runs/`, a newer request giving up the older one, and a project without a preview.

The preview's real tests are explicit too:

```sh
ASSET_TOOLING_BLENDER=/abs/blender BLENDER_TESTS=1 bun test ./test/preview.integration.ts
PLAYWRIGHT_MODULE=/abs/playwright/index.mjs ASSET_TOOLING_BLENDER=/abs/blender bun test/preview.browser.ts
```

The first compares every node of the starter chain, and a Town House, in a preview with a run of the same graph: the files have the same bytes. Its control is a changed value, whose preview does not have the run's bytes and whose tube has the vertex count the group's specification gives (spiral points × Resolution). It also counts what the producer ran for each change, and checks that a preview adds no run, no receipt and no cache entry and that a mesh operation runs as an ordinary step. The second drives the editor in a browser: the closed pane asks for nothing, the pinned node follows an upstream edit, the camera stays, a node that cannot be made leaves the last picture, and a Town House's `Windows` and `Wide Windows` change its triangle count. It prints the seconds from each change to the picture.

The real integration test is explicit and fails when a prerequisite is missing:

```sh
ASSET_TOOLING_BLENDER=/abs/blender BLENDER_TESTS=1 bun test ./test/geometry.integration.ts
```

It bakes the saved workflow through `bun src/cli.ts bake` and measures the geometry independently (`test/geometry-glb.ts`):

- every spiral point lies within 2·10⁻⁵ m of the analytic spiral computed from the Spiral settings, and the spiral reaches the viewer as Blender's evaluated polyline;
- the tube has one ring of 16 vertices per spiral point, and every vertex lies the requested radius from the analytic spiral;
- the cut tube is smaller and keeps nothing inside the cutter;
- every scattered point lies on the cut tube, and the point count follows the density over its area;
- Instance on Points places one instance per scattered point, in point order, at the point and at scale 0.05, and its realized mesh holds one scaled cutter block on every point;
- the curve and the points reach the viewer's data intact.

Each check has a negative control that it detects: a spiral 1 % wider, a wrong tube radius, points moved off the surface, blocks at another scale and a point without a block. The test also checks that an identical bake is a cache hit for every node with the same digests, and that a cold replay reruns Blender to the same bytes. Changing the seed reruns only the scatter and the instancing. Changing the spiral or the radius reruns everything downstream. A connected value node supplies its input. Points reach Points to Curve, and Curve to Mesh sweeps the NURBS that Blender evaluated, which is also what the viewer draws, not its control polygon. A graph saved before kinds runs after its ports are typed, with notices and no interface change. Studio's accept rule, its port types in Workflow Editor's type check and the producer's `geometryKindAccepts` agree on all 36 pairs of kinds. The negative controls are:

- geometry connected into a value port;
- a value connected into a geometry port;
- an out-of-range value;
- a mesh into a curve input, both from a group and from the cutter block, and points into a mesh input, including a point cloud as another scatter's Instance. Each is refused before Blender runs, nothing is published, and the producer's cache is unchanged. The producer, given the same mesh directly, refuses it with its own message;
- the previous starter graph's mesh-into-curve connection, which is now refused;
- copies of the library with an added, a removed and a retyped socket, a socket whose kind changed and an unsupported group, and one with only a changed digest.

`test/geometry.browser.ts` checks filtered creation, Spiral collapse and socket inspection, grouping and ungrouping, a refused connection in the port menu and by dragging, the inspector, a run, node inspection of a curve and a point cloud, downloads, a cached rerun, a drifted file, a graph saved before kinds and a headless replay in Chromium. Run it with `PLAYWRIGHT_MODULE` pointing to a Playwright installation. To keep its screenshots, set `GEOMETRY_SCREENSHOTS` to a directory.

## World assets

Use the setup described above and Blender 5.3 on Linux x86-64. The MTree generator, which no saved workflow needs any more, uses Blender's CPython 3.13. Nor does one need Infinigen. Install [uv](https://docs.astral.sh/uv/) only to add one of the Infinigen generators from the palette: their optional Python 3.11 environment takes about 2.3 GiB here, and `--infinigen` fetches it. Hamlet needs one other outside tool, French Houses, for its house. The street, the garden, the landforms, the woodland and the ground cover need only the Geometry Nodes library.

From procgen-studio, give the pinned producer the outside tools once, then start an editable session. They take several gigabytes. When another Asset Tooling checkout on the machine has fetched them, link its copy instead of downloading a second one:

```sh
mkdir -p .producers/asset-tooling/.asset-tooling
ln -s /path/to/asset-tooling/.asset-tooling/world-sources /path/to/asset-tooling/.asset-tooling/infinigen-env \
  .producers/asset-tooling/.asset-tooling/
```

`world-sources` holds the tools every external generator needs, `infinigen-env` the Python environment of the Infinigen generators. The directory is ignored by Git and stays when `bun run producers` moves the checkout to a new pin. A generator checks its files against the producer's pins before it runs and names a missing or different one. Do not run the fetch through a link: it would write into the other checkout.

When an Infinigen generator answers `Expected <package>==<version>. Sync the Infinigen environment.`, the linked environment is older than the pin's `adapters/blender/infinigen-requirements.txt`. Leave the other checkout's environment as it is. Remove the link and give the pinned producer an environment of its own. With hard links from uv's cache it downloads only the packages that changed and takes almost no room:

```sh
cd .producers/asset-tooling && rm .asset-tooling/infinigen-env
UV_LINK_MODE=hardlink uv venv --python 3.11 .asset-tooling/infinigen-env
UV_LINK_MODE=hardlink uv pip sync --python .asset-tooling/infinigen-env/bin/python adapters/blender/infinigen-requirements.txt
```

Without a copy to link, fetch them, then set up the session:

```sh
(cd .producers/asset-tooling && bun scripts/fetch-world-sources.ts --infinigen)
export ASSET_TOOLING_BLENDER="$(command -v blender)"
export TMPDIR="$HOME/.cache/tmp-blender"
mkdir -p "$TMPDIR"
bun src/cli.ts studio --project projects/geometry/project.ts \
  --workflow projects/geometry/hamlet.workflow.json --out ../artifacts/world
```

On the shared Linux GPU host, graphs of node groups alone need no lease. Put the whole command under `heavy --gpu` for a graph that bakes maps. Do not point `ASSET_TOOLING_BLENDER` at Asset Tooling's `scripts/blender-heavy.sh` for a Studio run: one Blender stays open for the run and keeps the lease, and the separate runs it is compared with then wait for it without end.

Choose a file with `--workflow`, edit a node, apply the change and run the graph. Select the node to inspect or download its mesh. **World assets** contains the external generators. **Geometry Nodes library** contains our own groups, among them Terrain, Cliff, Mesa, Boulder and the street and scatter tools. **Materials** has stone, wood and plaster and the step that puts one on a mesh. **Mesh operations** reduces a mesh and bakes its surface.

These graphs build bounded assets and previews. Worldgen owns streamed terrain, roads and placement: see [the one owner per overlap](../../docs/domain/world-building.md#find-the-one-owner-of-terrain-roads-scatter-trees-and-rocks) before growing a landform, street or scatter graph into a world.

| Workflow | What to try | Source and limits |
| --- | --- | --- |
| [Hamlet](hamlet.workflow.json) | Raise Floors, change the roof curve, vary the tree's Density and Branch Length, or set Leaf on Dress Leaves to 0 for hornbeam. Reshape the boulder with Seed, Bowls and Roughness. | IRCSS French Houses uses one footprint. The tree and the boulder are our own groups. |
| [Garden](garden.workflow.json) | Reseed a chair, bench, sofa or flower head. Change the table's dimensions or its Base (four legs, a pedestal or two frames), the chair's or the bench's Back (slats or a panel), the sofa's Arms or the plant's leaf count. | All six are our own Table, Chair, Bench, Sofa, Plant and Flower groups, ports of Infinigen's, and the graph runs on the Geometry Nodes library alone. The flower has a seed of its own, 15. Table dimensions describe the design. Splayed legs can extend past the tabletop. |
| [Street](street.workflow.json) | Set Bend to zero, widen Road Width or adjust Sidewalk and Curb Height. Replace Street Path with another level curve. | Blender sweeps three capped sections. Use unit curve radii, no tilt and bends wider than half the total profile. No junctions, road network or terrain fitting. |
| [House](house.workflow.json) | Change a Window's panes or turn its Shutters on, raise Floors on House Plan, or disconnect Timber Frame. See [a house from its parts](#a-house-from-its-parts). | Our own Town House as fourteen nodes of its parts. It needs an Asset Tooling checkout that has them, and does not replace the French House of Hamlet. |
| [Landforms](landforms.workflow.json) and [Badlands](badlands.workflow.json) | All six landforms are our own groups: Terrain, Cliff and River, and Canyon, Mesa and Volcano. Change Width, Depth, Height, Seed or Detail (the metres between points) on them, and each one's own shape, such as Features, Distortion, Plateau, Meander, Terraces, Crater or Lava. | Both graphs run on the Geometry Nodes library alone, without the outside tools. River produces relief only, with a second material for its bed and no water, and Volcano marks its lava with a material. All are height fields: they have no overhangs, and their facets are flat unless Smooth is on. |

Open [Groundcover](groundcover.workflow.json) to inspect plants of our own Plant group scattered over a six-metre patch of Terrain. The graph runs on the Geometry Nodes library alone. The Instances GLB uses `EXT_mesh_gpu_instancing`. The Worldgen preview manifest lists individual triangle meshes only.

To scatter vegetation, connect a landform's Mesh to Scatter on Surface → Surface and the plant's Mesh to Instance. Start with a low density such as 0.02 points per square metre. Inspect Instances before increasing density. A high resolution plant repeated across a large surface can be expensive.

The outputs are separate meshes in metres. An Infinigen generator added from the palette evaluates Infinigen before the Blender 5 cache lookup, including on a cache hit. No saved workflow has one. The portable material colours approximate the original shaders. Check the [source notices](https://github.com/moritzbrantner/asset-tooling/blob/main/THIRD_PARTY_NOTICES.md#world-mesh-sources) before redistribution. Games own placement, collision and performance budgets.

For a reproducible handoff, save the graph and substitute its filename below. A run containing triangle meshes includes a local preview kit. Worldgen opens that run directly.

```sh
run=$(bun src/cli.ts bake --project projects/geometry/project.ts \
  --workflow projects/geometry/hamlet.workflow.json --out ../artifacts/world)
(cd ../worldgen && cargo build -p worldgen-wgpu-viewer)
heavy --gpu ../worldgen/target/debug/worldgen-wgpu-viewer --studio "$run" --no-forest
```

On an unshared host without heavy, run the viewer directly. The preview lays meshes out for inspection. It grounds each asset at one point, so a long street can float or clip into sloped ground. It does not update live as you edit. Run `bun test ./test/world-assets.integration.ts` with the environment above to check all six workflows, fresh-cache repeats, seed and dimension edits and negative controls for ignored dimensions. It also checks the table's four legs against a pedestal, the chair's slats against a panel back, and how much of the ground the plants of Groundcover and Woodland cover against the same plants at the scale they had before.

For a fuller crown in Hamlet, set Density to 3.4, Branch Length to 3.8 and Leaves per Point to 7 on Tree, as Woodland has them.

## Open and reuse a workflow node

New Town House nodes show seven controls for the seed, dimensions, floors, windows and roof. Double-click **Town House** or select it and choose **Open parts** for the full graph. The first internal edit makes a local copy. Select a child and choose **Parameters** to expose an input in the parent inspector. The output node also appears here. Use **Root** or the breadcrumbs to return to a parent. **Parts** jumps to a subworkflow without having to locate it on the canvas.

Use **Workflow node** in the selection bar for these operations.

- **Make local** detaches the current instance immediately. **Clone workflow** adds an independent copy alongside it.
- **Edit shared definition** edits linked instances in the open workflow and the matching browser template. Instance values that differ from the old default stay local. Previously downloaded files are independent snapshots.
- **Save as reusable node** names a copy, links the current instance to it and saves it in this browser under **My workflows**. Use **Save workflow** for a portable copy containing the complete nested definition.
- **Group upstream as workflow** wraps the selected output and its exclusively owned inputs. Wires from sources used elsewhere become input ports. For a hand-picked selection use **Compose**. **Unpack workflow** restores one level.

![The seven controls on Town House and its workflow node commands](review/workflow-node.png)

![A window inside the cloned house with its Blender preview](review/workflow-window.png)

The live Studio previews the part you select. An ordinary workflow node forwards the result node's outputs. A selection made with Compose keeps its distinct output ports and previews the first exported result. Open it to inspect individual outputs. Wires override exposed settings. Disconnect external wires before removing their ports.

The [module adapter](modules.ts) expands definitions for the geometry compiler, Blender and the preview session. It preserves the authored graph for saving and replay. Nesting is limited to 24 levels and 8,192 nodes including wrappers. Add another built-in by pairing a part graph with explicit input bindings, then check its output against the producer at the same settings. The Town House uses [the house list](house.list.json) and Blender's float32 window dimensions. Existing single-group houses keep their fast path through the producer until edited internally.

The [library builder](steampunk/library.ts) writes **House.html**, **House.workflow.json**, linked **Assemblies.html**, flat files under **graphs** and grouped copies under **modules**. It compares every migrated node, setting and connection against the source, including hit and collision branches. **Save library** preserves linked part settings. Save structural changes and new parameter interfaces with **Save workflow**.

## A house from its parts

[House](house.workflow.json) builds a town house from fourteen nodes of the Geometry Nodes library alone. They are the parts Asset Tooling's Town House is made of ([the parts of a house](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#the-parts-of-a-house)): the one Town House node is those same groups wired together inside Blender, so for the same settings the graph's House and the one node give the same mesh. Asset Tooling's `test/blender/recipes/town-house-parts.test.ts` checks that.

![The house as a graph of its parts](review/house-graph.jpg)

```sh
ASSET_TOOLING_BLENDER=… bun src/cli.ts studio --project projects/geometry/project.ts \
  --workflow projects/geometry/house.workflow.json --out ../artifacts/house
```

The part groups are in Asset Tooling since [moritzbrantner/asset-tooling#1456](https://github.com/moritzbrantner/asset-tooling/pull/1456), whose merge `producers.json` pins.

| Node | What it does | What to try |
| --- | --- | --- |
| **House Plan** | Splits every wall of every floor into bays and draws the line of the eaves. It builds no mesh: select it to see the bays' outline. | Seed, Floors, Width, Depth, Jetty, Lean, Window Spacing. Everything after it follows. |
| **Door** | Takes one bay of the front's ground floor and stands the door in it. | Width, Height. |
| **Window**, **Wide Window**, **Gable Window** | One window each: frame, panes and bars, with a sill board and shutters where asked. | Panes Across and Panes Down, Frame, Reveal, Shutters, Sill. Width and Height are the glass in metres. |
| **Windows** | Picks the bays that get a window and makes the window it is given the size of each opening. | Windows, Gable Windows, Wide Windows. Connect another Window. |
| **Walls** | A panel for every bay, cut round the door and the windows. | Disconnect it to see the frame alone. |
| **Timber Frame**, **Wall Stones**, **Flower Boxes** | Bands, posts and braces; stones in the ground floor; boxes under upper windows. | Relief, Stones, Flower Boxes. |
| **Roof** | The roof on the eaves, with its gables, and the places for dormers and chimneys. | Roof Height, Roof Flare, Overhang, Tile Course, Dormers, Chimneys. |
| **Dormers**, **Chimneys** | A dormer or a stack at the places the roof hands on. | Disconnect one to leave it off. |
| **House** (Join Parts) | One mesh of the parts, with one material slot per name. | Select it to see the whole house. |

To change the windows, edit a Window node, or connect another Window to Windows. Below, the one Town House node, the graph as saved, and the graph with Panes Across 3, Panes Down 4, a thinner Frame, Sill 0.06 and Shutters on in Window and Wide Window:

![The one Town House node, the graph, and the graph with other windows](review/house-one-node-graph-other-windows.jpg)

- **What reruns.** A changed Window reruns that node, Windows and House, and the parts that read Windows' bays or sills only when the opening changed. The other nodes come from the cache. Each run that does start builds the buildings family's node trees first, about 5 s here.
- **Window sizes are metres.** Town House sizes its windows by its Floor Height. A graph has no node that multiplies, so after changing Floor Height on House Plan set the Window nodes yourself: Width 0.30 of the floor height (0.67 for the wide one), Height 0.455, Frame 0.094, Bar 0.034.
- **One seed.** House Plan hands its Seed on with the bays and the eaves, and every part draws from it.
- **Not there yet:** the whole house as one node that opens into these parts. The editor has composed nodes, and this project still refuses them when it compiles a graph.

## Rocks, cliffs and terrain

Open [Limestone cliffs](limestone-cliffs.workflow.json) or [Mesa scree](mesa-scree.workflow.json) in Geometry. The relief comes from our own Cliff and Mesa groups, the stone from our own Boulder group. Both graphs run on the Geometry Nodes library alone, without the outside tools of the setup above. Select **Rock Field** to inspect the assembled patch. The graph below is Limestone cliffs as it is now. The two relief pictures under it and the Worldgen previews were taken before the changeover, with the Infinigen cliff and mesa as the relief and the tool's boulder as the stone: [the same graphs before and after](#change-a-node-over-to-another-group).

![Terrain and boulder connected to Rock Field](review/rock-field.png)

| [Limestone cliffs](review/limestone-cliffs.png) | [Mesa scree](review/mesa-scree.png) |
| --- | --- |
| ![36 m limestone relief](review/limestone-cliffs.png) | ![42 m mesa relief](review/mesa-scree.png) |

To reuse the graph, connect an upward-facing mesh in metres to **Terrain** and a solid stone to **Rock**. Keep the node IDs for the collision recipe, or update its model keys. Change the terrain seed to reshape the land, the boulder seed to reshape the source stone, or the field seed for placement, proportions and weathering. Spacing separates centres. Density sets the candidate count per square metre. Zero removes the stones. Burial sinks the rock pivot into the ground. Cliff Angle and Bed Height control exposed strata. Inspect the result after large scale or slope edits. Spacing does not guarantee disjoint footprints.

From this checkout with the Blender environment above, bake a complete run with one command.

```sh
run=$(heavy --gpu bun src/cli.ts bake --project projects/geometry/project.ts \
  --workflow projects/geometry/limestone-cliffs.workflow.json \
  --collision projects/geometry/geology.collision.json --out artifacts/geology)
```

With `--lods`, the producer bakes Rock Field’s five source materials into a single mapped surface per level. Inspect the raw graph for material IDs and the [application kit](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#baked-surfaces) for the actual game mesh. The descriptor records the original triangle count, source silhouette and normal map budget. Keep the glTF, buffers and images together. The separate terrain output keeps its regular source grid for Worldgen’s `--landform` mode, which applies Worldgen’s own terrain materials.

The optional `--collision` accepts a [model recipe](geology.collision.json) and implies `--lods`. Asset Tooling compiles the chosen variants after verifying their hashes. The run receipt covers the recipe, `collision.json`, and the four display levels in `lods/`. Use the combined `rock-field` mesh and its LOD1 triangle collision together. The bare `terrain` and the loose `boulder` with its LOD2 convex hull are separate alternatives. Placing all three at the same origin duplicates geometry.

[Worldgen cliff preview](review/worldgen-cliffs.png) and [mesa preview](review/worldgen-mesa.png) show the assembled and bare surfaces side by side. The viewer's `--studio "$run/lods" --no-forest` mode places patches over its existing world at one anchor. Their edges can float or clip. It does not stitch patches into streamed ground or load collision into gameplay.

Run `heavy --gpu bun test ./test/geology.integration.ts` to rebuild both graphs, check fresh-cache repeatability and seed edits, test actual stone contact, compare collision triangles with the chosen mesh and check perimeter edges at every display level.

## Simplify and bake in the graph

Open [Baked cliffs](baked-cliffs.workflow.json) to follow one rock field from generator to baked mesh: **Rock Field → Simplify Mesh → Bake Maps**. Bake Maps takes two meshes. **Detailed** is the rock field, whose surface it keeps as maps. **Mesh** is the reduced one that takes them. The result has one material with an object-space normal map, a base colour, and occlusion, roughness and metallic in one image. The viewer shows all three.

![Rock Field, Simplify Mesh and Bake Maps in one graph](review/baked-cliffs.png)

![The rock field, the reduced mesh and the reduced mesh with its baked maps](review/baked-cliffs-stages.jpg)

Change **Triangles** on Simplify Mesh to run only the simplification and the bake again. Change **Texture Size** to run only the bake. The generators and the field come from the cache. Studio refuses a curve or points into either operation before Blender starts. Asset Tooling refuses a budget the separate stones cannot reach, and a baked mesh fed back into a group, whose turned or instanced copies would be lit wrongly. Bake last, and use `--lods` on a graph without Bake Maps: levels are baked from the detailed mesh, each with its own maps.

Asset Tooling owns [the operations](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#mesh-operations). Run `ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/bake.integration.ts` to check the triangle budget, bounds and maps, what each edit reruns, and the refused graphs. It needs none of the outside tools above.

## Give a mesh a material and bake it

Open [Material cliffs](material-cliffs.workflow.json) to give the same rock field one authored stone: **Rock Field** and **Stone Material → Set Material → Simplify Mesh → Bake Maps**. Set Material replaces the field's five materials, Simplify Mesh passes the stone on, and Bake Maps writes its colour, roughness and relief into the maps. Connect the dressed mesh to Bake Maps' **Detailed** input. That is the mesh it reads the surface from.

![The dressed field in its plain colour, and the reduced mesh with the stone in its maps](review/material-cliffs.jpg)

- **Until the bake a viewer shows one plain colour.** glTF cannot hold shader nodes, so the material travels as its colour and roughness with a record that Bake Maps rebuilds the nodes from. A material node itself is shown as a ball in that colour.
- **Color** and **Roughness** are the means of the finished surface. Color is linear, not sRGB. **Size** is in metres: this 36 m field takes 5 m patches, a single boulder the default 0.8 m.
- **Change a setting** of the material to run it, Set Material, Simplify Mesh and Bake Maps again. The terrain, the boulder and the field come from the cache.
- **For another material**, add Wood Material or Plaster Material and connect it to Set Material instead, or replace the node in the file: `bun scripts/replace-node.ts projects/geometry/material-cliffs.workflow.json stone "Plaster Material" size=4`.

[Asset Tooling](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#materials) owns the material groups and their settings. One it adds appears under **Materials** after the next pin update, without a change here.

Run `ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/material.integration.ts` to measure the baked colour and roughness against the authored ones, check what an edit reruns and that a rebuild gives the same bytes, and see the measurement catch a bake that ignores the material or loses its roughness. It also checks the connections that are refused before Blender starts.

## Build a kit's outcrop

Open [Limestone outcrop](limestone-outcrop.workflow.json) to build `outcrop-1` of the [limestone kit](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md) as a graph: **Bedded Rock → Simplify Mesh → Bake Rock Surface → Levels of Detail → Check Levels**, and **Collision Mesh** from the sculpt.

![Bedded Rock, Simplify Mesh, Bake Rock Surface and Collision Mesh in one graph](review/limestone-outcrop.png)

- **Bake Rock Surface** paints the reduced rock from CC0 scans: moss on top, dark in the cracks, soil at the foot.
- **Check Levels** refuses levels that break the kit policy, for example when a far level loses the rock's outline, and names the level.
- Asset Tooling's kit build runs the same steps with the same settings, so this graph's files are the kit's before it packs them into its atlas.

Change **Seed**, **Width**, **Depth**, **Height**, **Lean** or **Taper** on Bedded Rock for another rock. For quick previews set **Detail** to 0.08 and **Texture Size** to 256.

Run `ASSET_TOOLING_BLENDER=/abs/blender bun test ./test/outcrop.integration.ts` to compare every file with the kit's own steps, change the seed, and check that levels in the wrong order are refused. It needs the rock scans the [kit docs](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#build) list.

## Finish a set of rocks on one atlas, in the kit's colours

Open [Limestone rocks](https://github.com/moritzbrantner/asset-tooling/blob/main/adapters/blender/limestone-rocks.workflow.json) with `--workflow .producers/asset-tooling/adapters/blender/limestone-rocks.workflow.json`. The file is in Asset Tooling because its [kit build](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#edit) takes these pieces from it. The graph finishes three pieces of the kit as a set: `outcrop-1`, `outcrop-2` and `ledge` are each sculpted, reduced and baked as above, **Pack Atlas** then puts all three on one material and one set of images, and **Grade Stone** gives that atlas the rock kits' colours.

![The three pieces with their own maps above, and on the shared atlas below](review/limestone-rocks-own-maps-above-atlas-below.jpg)

![The packed pieces above, and graded below](review/limestone-rocks-packed-above-graded-below.jpg)

- Pack Atlas copies each piece's maps texel for texel into a rectangle of its own and moves the UVs there. Nothing is scaled: the outcrops keep 1,024 pixels, the ledge 512.
- It has twelve mesh inputs and outputs. Connect as many as the set has. An unconnected output stays empty and is not offered as an asset.
- Pack after the bakes, and grade after packing. A mesh without baked maps is refused by name before anything is published.
- Grade Stone puts Greyhaven's stone grade on the packed colour: lightness stays, grass and moss go to a muted olive, and stone to one warm grey. Normal and roughness, UVs and shape stay as Pack Atlas made them, and the three meshes still share one set of images. Its outputs are the finished set. Graded piece by piece before packing, the atlas would differ from the kit's.
- A run publishes each packed mesh as its own GLB, and each holds the whole atlas. Packing textures once for a game is the kit build's job.

Change a piece's **Seed** to run only that piece, the atlas and the grade again. The other two come from the cache. For a fourth piece, add its three nodes and connect its bake to **Mesh 4** of Pack Atlas and that output to **Mesh 4** of Grade Stone.

Run `ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/limestone-rocks.integration.ts` to compare every file with the producer's own steps, measure rectangles, texels and the graded colour from the published GLBs with Asset Tooling's `test/atlas-measure.ts`, and check the cache and the refused mesh. It needs the four rock scans of the [kit docs](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#build) and takes about 10 minutes.

Not in this graph: levels of detail on the atlas, KTX2 and the kit's five scanned pieces.

## Publish a run as its kit's release

A run of [Limestone rocks](#finish-a-set-of-rocks-on-one-atlas-in-the-kits-colours) can become Asset Tooling's rolling release `limestone-rocks`. Start with a dry run. It builds the archive from the run's graph and compares it with the live release. It uploads nothing:

```sh
heavy --gpu bun src/cli.ts publish --project projects/geometry/project.ts --run "$run" --release limestone-rocks --dry-run
```

- **What it builds:** Asset Tooling's own kit build, with the run's graph in place of the kit's. This happens in a temporary copy, with the Blender settings and the separate cache of a release build. So the unchanged graph gives the archive that `scripts/build-limestone-rocks.ts` gives, whatever settings the run's Blender had.
- **What it prints:** the release, the games that load it, which pieces differ from the graph on Asset Tooling's `main`, every file that differs from the live archive, and Asset Tooling's own dry run of the publish. The archive is kept in `out/releases/<run>/limestone-rocks/`.
- **What it refuses before building:** a run with a missing or changed file, and a run without one of the kit's pieces. A graph whose Check Levels node refuses its levels never finishes, so there is no run to publish.
- Pack Atlas and Grade Stone are named as not part of the release. The kit packs and grades these pieces with its scanned ones.

Without `--dry-run` the command publishes, so ask the owner first. It uploads nothing itself. It starts Asset Tooling's `publish-releases.yml` for the release and prints where to follow it. That workflow builds from the graph on `main`, so a run with other settings is refused with the pieces that differ. Save its graph over `adapters/blender/limestone-rocks.workflow.json` in a checkout of Asset Tooling and open a pull request there. The merge publishes the release.

For another kit whose graph Asset Tooling builds from, add its release to [`releases.json`](releases.json) with the graph's path in Asset Tooling and the nodes the kit takes.

The dry run needs what the [kit build](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#build) needs, among them all its scans and `ktx`, and an authenticated `gh`. `bun test ./test/publish.test.ts` checks the refusals and the reported differences without a producer. Run `ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/publish.integration.ts` to compare the archive with the producer's own build and with that of another seed.

## Produce application LODs

Add `--lods` to the Geometry adapter for one bake, a `--vary` batch or the local Studio server. It uses the same producer checkout and cache as the graph. Every triangle mesh goes through Asset Tooling's [LOD profiles](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md#application-lods). The producer checks each chain before the run is saved. Curves, points and instance-only outputs remain in the original run.

```sh
run=$(bun src/cli.ts bake --project projects/geometry/project.ts \
  --workflow projects/geometry/hamlet.workflow.json --lods --out artifacts/world)
heavy --gpu ../worldgen/target/debug/worldgen-wgpu-viewer --studio "$run/lods" --quality low --no-forest
bun .producers/asset-tooling/scripts/studio-lods.ts "$run/lods" "$run-fixed" --fixed 2
```

The run still opens at full resolution. Its `lods/` directory is a separate, portable kit. The workflow receipt covers both. Batch comparison reports the far triangle total and unique mesh, buffer and texture bytes. High and Medium load all eligible levels in advance. Low skips full detail on multi-level pieces. For a smaller fixed package, choose level 0–3 as above. Run Worldgen's `studio_load` example on the raw, adaptive and fixed directories to compare loading on your machine.

Start another asset by changing the workflow or its settings. To process an existing run or standalone GLB, use Asset Tooling directly. A rejected mesh stops the optimized bake and names the failing piece. The raw workflow can still be baked without the flag. Review silhouettes, materials and transitions in the intended consumer before using a kit in a game.

Run `bun test ./test/geometry-lods.integration.ts` with the Blender environment above. It repeats a street bake, changes its length and curve, reads actual triangle positions at every level and corrupts a temporary far mesh to check receipt verification.
