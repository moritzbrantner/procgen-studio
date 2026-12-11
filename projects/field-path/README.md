# Field-path layout workflow

The bundled graph lays out a 6 × 5 farm of field paths with Wave Function Collapse and composes the image from Asset Tooling's textured field-path tiles. Change the grid, the layout seed, the tile weights or the pinned cells, run it, and inspect the layout with its tile codes.

![Layouts for seeds 1 to 4 with path.1110 pinned at (3, 2), compared side by side](review/seeds.jpg)

## The graph

| Node | What it does |
| --- | --- |
| **Field-path tiles** | Builds (or reuses) Asset Tooling's sixteen field-path pieces in the chosen appearance, `farm-track` (64 px) or `meadow-path` (48 px). Each tile carries its `field-path-connection-v1` description. |
| **Collapse a tile layout (WFC)** | Width and height in tiles, the layout seed, a weight per piece (0 leaves it out), pinned cells and the solver budget. Its output is the grid of piece ids, such as `path.0110`. |
| **Compose the layout image** | Lays the tiles out by the grid with the producer's `recipe.field-path.composition@1` operation. |

A piece's id lists its ports in north, east, south, west order: `path.0110` connects east and south. Cells are addressed by `x` to the right and `y` downwards from the top-left cell (0, 0). A pin is `{"x": 2, "y": 2, "tile": "path.1111"}`.

The adapter reads which pieces may sit side by side from the tiles themselves. `canConnectFieldPaths` decides every pair in all four directions. Pieces keep their identity and orientation: a turned piece is a different piece that the producer draws separately, and no pixels are rotated. The layout is closed: a border cell can only hold a piece whose outward edges are field, so no path leaves the layout. A pin on the border that would open a path off the edge is refused before solving.

The solver is the `wfc-simple-tiled` process from [rust-kernels](https://github.com/moritzbrantner/rust-kernels) (`crates/wfc-json`). Studio sends it one `rust-kernels.wfc.simple-tiled.v1` request with the selected pieces, their adjacency and the fixed domains of the border and pinned cells. A piece's kernel tile id is its port bits as a binary number. The same request always gives the same layout.

## Build and inspect

Install the Studio dependencies with `bun install --frozen-lockfile` and build the sibling Workflow Editor (including its example stylesheet) and Workflow Runner. Clone Asset Tooling and run `bun install --frozen-lockfile` there. The field-path tiles are generated from code, so they need neither Blender nor Git LFS. Build the kernel in a rust-kernels checkout with `cargo build --release -p rust-kernels-wfc-json`.

```sh
bun src/cli.mjs studio --project projects/field-path/project.mjs \
  --asset-tooling ../asset-tooling --wfc-kernel ../rust-kernels/target/release/wfc-simple-tiled \
  --out ../artifacts/field-path --port 4785
```

`--wfc-kernel` defaults to `../rust-kernels/target/release/wfc-simple-tiled`. Open the printed address, select **Collapse a tile layout (WFC)**, change its settings and **Apply**, then **Run workflow**. **Inspect layout** shows the composed image. **Show tile codes** overlays each cell's piece and outlines the pins. The side panel lists the replay inputs, the solver's work and the evaluator's result. To compare seeds, open **Variations**, choose **Collapse a tile layout (WFC)** → **Layout seed** and enter a list such as `1, 2, 3, 4`.

A run saves these files under `out/runs/<id>`:

- `layout.png`: the composed image.
- `layout.json`: the grid, the seed, pins, weights and budget. It also records the solver stats and Asset Tooling's `evaluateFieldPathLayout` report. The kernel binary's SHA-256 and rust-kernels revision are included, as well as the Asset Tooling revision and the composition output.
- `kernel-request.json` and `kernel-response.json`: the exact solver exchange. Pipe the request into `wfc-simple-tiled` to replay it.
- `explore.html`, `workflow.json`, `workflow.html` and `workflow.receipt.json`.

Before composing, the adapter checks the kernel's grid with `evaluateFieldPathLayout`. If the pins contradict each other or the boundary, the kernel proves a contradiction and the run fails with the cell. The same happens when the budget runs out (the kernel says which), when the kernel rejects the request or when the grid fails the evaluator. No completed run is written in any of these cases.

## Replay

```sh
bun src/cli.mjs bake --project projects/field-path/project.mjs --workflow /path/to/field-path.workflow.json \
  --asset-tooling ../asset-tooling --out ../artifacts/field-path
bun src/cli.mjs bake --project projects/field-path/project.mjs --asset-tooling ../asset-tooling \
  --out ../artifacts/field-path --vary layout.seed=1..6
```

## Tests

`bun test projects/field-path/wfc.test.mjs projects/field-path/viewer.test.mjs` covers the settings, the request built from connection descriptions, the boundary domains and the kernel's answers. It needs no producer or kernel and runs in the hosted job. `projects/field-path/project.test.mjs` compiles saved graphs with the built Workflow Editor and Runner.

The real integration test is explicit and fails when a prerequisite is missing:

```sh
FIELD_PATH_ASSET_TOOLING=/abs/asset-tooling FIELD_PATH_WFC_KERNEL=/abs/rust-kernels/target/release/wfc-simple-tiled \
  bun test ./test/field-path.integration.mjs
```

It bakes the saved workflow through `bun src/cli.mjs bake`. Asset Tooling's evaluator then checks the exact grid, and the producer's world renderer checks the composed image against it. It replays the workflow, sweeps six seeds and bakes an edited pin. It also runs the negative controls: a corrupted grid, contradictory pins, an exhausted budget and an invalid kernel request. `test/field-path.browser.mjs` edits the seed and a pin in the Studio, saves, runs, inspects and replays the graph, and bakes seed variations from the panel. Run it with `PLAYWRIGHT_MODULE` pointing to a Playwright installation. To keep its screenshots, set `FIELD_PATH_SCREENSHOTS` to a directory.
