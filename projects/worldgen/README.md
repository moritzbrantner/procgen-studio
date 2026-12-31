# Worldgen project

Set a world seed, the biomes, the settlement rules and an area, run the graph, and inspect the minimap, the heightfield and the routes of that ground. [Worldgen](https://github.com/moritzbrantner/worldgen) generates all three with its `worldgen-studio` command. Studio writes the request, checks the files and shows them.

![The minimap, heightfield and routes of green hills in the Studio viewer](review/outputs.jpg)

## The graph

| Node | What it sets |
| --- | --- |
| **Seed** | The seed as typed on the Worldgen page. |
| **Biome** | Where tundra, mountains, drylands and forest grow: five climate thresholds, each -1 to 1. The rest is plains. |
| **Settlement Rules** | The density (0 is none, 1 is the default) and, as JSON, what differs from Worldgen's default rules. |
| **World Plan** | The area's centre and half extent in metres, and the metres per pixel. It runs Worldgen. |

World Plan has three outputs:

- **Minimap**: Worldgen's map picture.
- **Heightfield**: a 16-bit greyscale PNG of the final ground. `manifest.json` gives the heights of black and white.
- **Routes**: settlements, roads, streets and lanes, and the camera flight along the river, as JSON in world metres.

A changed biome moves the minimap, the heightfield (each biome has its own relief) and the settlements and ways. The grid, the lakes' places and the river's course stay.

![Green hills with the default biomes and with the warmest tundra raised to -0.05](review/biomes.jpg)

The ranges, the rule names and the file formats are in Worldgen's [Studio producer guide](https://github.com/moritzbrantner/worldgen/blob/main/docs/studio-producer.md). To print the defaults, run `cargo run --release -p worldgen-studio -- --print-default-biomes` or `--print-default-rules` in `.producers/worldgen`.

## Build and inspect

[Set up Studio and its pinned producers](../../README.md#set-up), which needs Rust for Worldgen. From the Studio checkout, run:

```sh
bun src/cli.ts studio --project projects/worldgen/project.ts --out ../artifacts/worldgen --port 4787
```

Open the printed address, change a node, **Apply** and **Run workflow**. The saved graph takes about 15 seconds. **Inspect world** opens the three maps. Point at one to mark the same place on the others.

To compare seeds, biomes or densities, open **Variations** or use the command line:

```sh
bun src/cli.ts bake --project projects/worldgen/project.ts --out ../artifacts/worldgen \
  --vary "seed.seed=green hills,blue lake" --vary biomes.tundra.maxTemperature=-0.28,-0.05
```

A run saves `minimap.png`, `heightfield.png`, `routes.json`, `request.json`, `manifest.json`, `explore.html` and the workflow with its receipt under `out/runs/<id>`. To replay the request without Studio, pass `request.json` to `worldgen-studio`.

To use a Worldgen checkout you are editing, pass `--worldgen ../worldgen`. The run builds it first.

## Run it in a browser

The [published graph](https://moritzbrantner.github.io/procgen-studio/worldgen/workflow.html) has **Run workflow** too. There the page runs Worldgen itself, compiled to WebAssembly, in a worker. The graph, the checks and the viewer are the local ones, and the files have the bytes of a local run at the same Worldgen revision. A run takes about as long as a local one, and **Cancel run** stops it at once.

![The published graph after a run with the seed river bend, with the link to its maps](review/page-run.jpg)

Open **Results** for the viewer and the downloads. They stay until you close the tab. For a run with a receipt, or for variations, save the graph and run it in the local Studio.

## What a run checks

A run fails, and leaves nothing behind, when:

- Worldgen refuses a setting. The message names the field.
- a file differs from its checksum, or an image is not the size of the grid or not in its pixel format.
- the map does not cover the area.
- a road does not reach the map, or a street belongs to no listed settlement and does not reach it either.

Roads are whole, so they can run on past the map's edge. The river flight is fixed by the seed and does not follow the area. The viewer says how much of it is on the map.

## Add a setting

Once `worldgen-studio` reads a new part of the request, add an entry to `sources` in [`catalog.ts`](catalog.ts): the node's template and the request fields its settings give. The new node also needs its place and its wire in `worldgen.workflow.json`.

## Tests

- `bun test projects/worldgen` needs no Worldgen. The hosted job runs `worldgen.test.ts`. `project.test.ts` also needs the built workflow packages.
- `bun test ./test/worldgen.integration.ts` runs the pinned Worldgen for about two minutes. `WORLDGEN_TEST_DIR` names another checkout.
- `PLAYWRIGHT_MODULE=/abs/playwright/index.mjs heavy --gpu bun test/worldgen.browser.ts` edits and runs the graph in the Studio, and saves screenshots under `artifacts/screenshots/`.
