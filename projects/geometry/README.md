# Geometry workflow

Compose geometry from the groups in Asset Tooling's reviewed Geometry Nodes library. Each group is a node in the palette: its exposed inputs are inspector settings and input ports, and its geometry sockets are typed ports that connect group to group. Meshes, curves and point clouds all flow across those connections. Each node runs in the pinned Blender through Asset Tooling, and an unchanged node is reused from the producer's cache. Select a node to see its geometry in 3D and download it with its receipt.

The bundled graph sweeps an arch curve into a tube, cuts a block out of it and scatters points over what is left:

![The palette lists the library's three groups next to the bundled graph](review/palette.png)

![The scattered point cloud of the bundled graph in the viewer, with its downloads](review/points.png)

| Node | What it does |
| --- | --- |
| **Arch curve** (Starter geometry) | A Catmull-Rom arch of radius 1.5 m with seven control points, as a curve sidecar. |
| **Curve to Mesh** | Sweeps a 0.25 m, 16-sided profile along the arch, with capped ends. |
| **Cutter block** (Starter geometry) | A 2.3 × 1.6 × 2 m box over the arch's upper right, with a `cut` material. |
| **Boolean Cut** | Removes the block's volume from the tube. The cut faces take the block's material. |
| **Scatter on Surface** | Scatters 40 points per m² (seed 3) over the cut tube. The output is a point cloud with each point's surface normal and instances on those points. |

## Where the nodes come from

Asset Tooling owns the library, Blender execution, the interchange format, the cache and the receipts ([geometry-nodes.md](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/geometry-nodes.md)). When the project opens, it calls `listGeometryNodeGroups()` and builds one template per group:

- Each input socket becomes an input port, and each value input also becomes an inspector field with the socket's default, limits and description. A value port's ID is the setting's path, such as `instance_scale` for *Instance Scale*. A connected value node therefore replaces the setting, and the Variations panel refuses to vary a connected setting.
- Geometry ports have one type, so they connect only to geometry. Value ports are numbers, booleans, number lists or text, and the ports' badges show the socket type (`float`, `integer`, `vector`…).
- A group that the producer marks unsupported (for example, one with a material socket) does not appear in the palette. A group whose sockets Studio cannot type is left out as well. The editor lists each such group with the producer's diagnostics.
- Each new node records the library's identity (`$library`: id, version, SHA-256) in its data.

The library has no primitive groups, so a graph's first curve or cutter comes in as **Starter geometry**: committed files in the producer's interchange (`fixtures/`, written by `fixtures/generate.mjs` with the producer's own `serializeGeometrySidecar`). These are the same kind of inputs Asset Tooling's tests feed in. **Number**, **Integer**, **Boolean**, **Vector**, **Colour** and **Text** nodes supply one value to any number of group inputs.

## Build and inspect

Install the Studio dependencies with `bun install --frozen-lockfile`. Build the sibling Workflow Editor (including its example stylesheet) and Workflow Runner. You also need an Asset Tooling checkout that includes [moritzbrantner/asset-tooling#1103](https://github.com/moritzbrantner/asset-tooling/pull/1103), with `bun install --frozen-lockfile`, and the Blender release pinned in its `adapters/blender/release.json` (5.3.0; `bun scripts/install-blender.ts <dir>` in Asset Tooling installs it).

```sh
ASSET_TOOLING_BLENDER=/path/to/blender-5.3.0-linux-x64/blender bun src/cli.mjs studio --project projects/geometry/project.mjs \
  --asset-tooling ../asset-tooling --out ../artifacts/geometry --port 4786
```

Open the printed address. **Expand node palette** lists the library's groups under *Geometry Nodes library*. Select a node to edit its inputs, **Apply**, then **Run workflow**. The run events list what each geometry input received and whether each group was a **cache hit** or ran in Blender. After a run, select a node and choose **Inspect the selected node in 3D** to open the viewer on it. Meshes and instances are drawn from the GLB, curves as lines (Catmull-Rom, Bezier and poly curves evaluated as Blender evaluates them, NURBS as their dashed control polygon) and point clouds as dots. The viewer offers each output's GLB and sidecar, the producer's `geometry-nodes.receipt.json` and the underlying generation receipt for download.

The producer's generation cache is kept in `out/.geometry-cache` (or `--producer-cache`). A run saves these files under `out/runs/<id>`:

- `outputs/NN-<node>.<socket>.glb` and `.geometry.json` for every output, and each group node's two receipts.
- `geometry.json`: each node's request as sent (values and geometry by file), its cache status and key, its outputs with their digests and summaries, the library identity, the Blender version, the Asset Tooling checkout and revision, and any library notices.
- `explore.html`, `workflow.json`, `workflow.html` and `workflow.receipt.json`. The receipt holds the SHA-256 of every file, and the run is verified when it is restored.

## Changed interfaces

The library changes. When a saved graph is opened or run, every group node's saved ports are compared with the group's current interface:

- An added, removed or retyped socket, a removed group or a group that became unsupported is an error. The editor shows it when the file is opened, and the run is refused. The message names the node and each change, and lists the saved values. The file is not changed. Replace the node from the palette to adopt the new interface.
- If only the library's digest or version differs, the graph runs. Each affected node gets a notice in the editor, the run events and `geometry.json`, because the same interface may now build different geometry.

## Replay

```sh
ASSET_TOOLING_BLENDER=… bun src/cli.mjs bake --project projects/geometry/project.mjs --workflow /path/to/geometry.workflow.json \
  --asset-tooling ../asset-tooling --out ../artifacts/geometry
ASSET_TOOLING_BLENDER=… bun src/cli.mjs bake --project projects/geometry/project.mjs --asset-tooling ../asset-tooling \
  --out ../artifacts/geometry --vary scatter.seed=1..4
```

## Limits

- Geometry sockets accept any geometry, and the library's interfaces do not say which component a socket expects. A mesh connected to Curve to Mesh's *Curve* input is passed through unchanged by Blender and is not rejected. The run events name what each geometry input received, for example `Curve ← mesh (GLB)`.
- No starter group outputs curves or turns points into new geometry. Curves enter as Starter geometry. Points cross an edge with their sidecar, but Curve to Mesh and Boolean Cut ignore them. Asset Tooling refuses to instance points on points, because instances of a point cloud cannot travel.
- Cancelling a run stops it between nodes. A Blender step that has started runs to completion.
- Only the reviewed library's groups can run. Local `.blend` files are out of scope.

## Tests

`bun test projects/geometry/catalog.test.mjs projects/geometry/sidecar.test.mjs projects/geometry/viewer.test.mjs` covers the templates built from a real listing (`listing-fixture.json`), unsupported groups, port types, drift review, request building, the sidecar reading the viewer draws from (checked against points evaluated by Blender 5.3.0) and the viewer's embedded data. These tests need neither the producer nor Blender, and they run in the hosted job.

The real integration test is explicit and fails when a prerequisite is missing:

```sh
GEOMETRY_ASSET_TOOLING=/abs/asset-tooling ASSET_TOOLING_BLENDER=/abs/blender BLENDER_TESTS=1 bun test ./test/geometry.integration.mjs
```

It bakes the saved workflow through `bun src/cli.mjs bake` and measures the geometry independently (`test/geometry-glb.mjs`):

- every tube vertex lies the requested radius from the curve;
- the cut tube is smaller and keeps nothing inside the cutter;
- every scattered point lies on the cut tube, and the point count follows the density over its area;
- the curve and the points reach the viewer's data intact.

It also checks that an identical bake is a cache hit for every node with the same digests, and that a cold replay reruns Blender to the same bytes. Changing the seed reruns only the scatter, and changing the radius reruns everything downstream. A connected value node supplies its input, and a point cloud reaches the next group with its sidecar. The negative controls are:

- geometry connected into a value port;
- a value connected into a geometry port;
- an out-of-range value;
- a point cloud as another scatter's Instance, which the producer refuses;
- copies of the library with an added, a removed and a retyped socket and an unsupported group, and one with only a changed digest.

`test/geometry.browser.mjs` drives the palette, the inspector, a run, node inspection of a curve and a point cloud, downloads, a cached rerun, a drifted file and a headless replay in Chromium. Run it with `PLAYWRIGHT_MODULE` pointing to a Playwright installation. To keep its screenshots, set `GEOMETRY_SCREENSHOTS` to a directory.
