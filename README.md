# Procedural Generation Studio

Open a procedural graph, edit its parameters, run it against its producer, then inspect or download the result. The same project adapter runs in a browser workbench or from the command line. The Studio can also export the editor as a self-contained HTML file.

[Search the world building field guide](https://moritzbrantner.github.io/procgen-studio/guide/) for workflows, failure symptoms and verification steps across Studio, Asset Tooling, Render Engine and Worldgen. The [Markdown source](docs/domain/world-building.md) also works offline.

Run `bun run guide` to list topics or `bun run guide "inverted bark"` to print matches. All search terms must match within one topic. To add a topic, write a unique level-two heading, link to the owning repository using a GitHub `blob/main` URL and include a **Check** paragraph. Keep recipes and configuration in their owning project. Run `bun run guide --check` with Asset Tooling, Render Engine and Worldgen checked out beside Studio to find missing reference paths. Run `bun run guide --build` for the Pages HTML in `dist/pages/guide/` and copy `site/style.css` to `dist/pages/` for local styling.

The Nodes pane starts open on screens at least 1160 pixels wide. Search the catalog, click
a result or drag it onto the canvas. Resize the pane with its divider, hide it, or use Float
and Dock to switch layouts. Edit common values directly on the colored nodes. Press Enter or leave a
number field to commit, or press Escape to cancel. Checkboxes and menus update immediately.
A wire supplies the value of a connected input. For advanced settings, select the node,
edit the inspector and click Apply. Expand Node
details to rename it or edit its coordinates. This works in the local Studio and newly exported
workflow editors. `bun run producers` builds the Workflow Editor package and stylesheet that exports
use. In a checkout of your own, rebuild both with `bun run build` and `bun run example:build`.

The upper bar switches, opens, saves and runs workflows. Check **Results** for downloads, events and variations, or **Review** for problems. On a small screen open **Workflow ▾** for these actions. In linked libraries, **Browse** searches assembly names and the parts they use. The second bar follows the selection. Use its star to save a node template or add a favorite. With the canvas focused, press **Tab** to search at the pointer or **Shift+Space** to hide both bars and panels. **Esc** returns to the editor. Drag a panel divider or use its arrow keys. **Layout** chooses which sizes and visibility settings this browser remembers for the project. Preferences stay out of exported files.

In Geometry, double-click a workflow node to open its parts. **Workflow node** lets you clone, detach, edit shared settings or [save a reusable node](projects/geometry/README.md#open-and-reuse-a-workflow-node).

In the local Studio, **Split** opens a pane beside the graph with the selected node's output in 3D. It is made again whenever a value on the node, or on a node it reads from, is committed, or a wire changes: only that node and the ones it depends on are computed, and only what changed is computed again. **Pin** keeps one node in view while you edit another. **Preview** gives the model the canvas alongside the parameter inspector. **Graph** closes the pane and stops preview work. A preview is not a run: **Run workflow** makes the verified output with its receipts. The [Geometry project](projects/geometry/README.md#preview-a-node-while-you-edit) has a preview.

[Open the game world gallery](https://moritzbrantner.github.io/procgen-studio/) to walk through Greyhaven, explore Brasswater’s linked assemblies, compare world and farm seeds, or inspect a forest render with the trees switched off. Edit graphs in the browser and save them for a local run. The [world plan graphs](https://moritzbrantner.github.io/procgen-studio/worldgen/workflow.html) also run in the browser.

## Set up

```sh
bun install --frozen-lockfile
bun run producers
```

The second command fetches Workflow Editor, Workflow Runner, Asset Tooling and Worldgen at the revisions in [`producers.json`](producers.json) into `.producers/`. It builds the two workflow packages and Worldgen's `worldgen-studio` command. Only the [Worldgen project](projects/worldgen/README.md) uses Worldgen, and only its build needs [Rust](https://rustup.rs/). Without Rust, name the others: `bun run producers workflow-editor workflow-runner asset-tooling`. The command leaves a copy alone that is already built at its pin. To move to another revision, change it in `producers.json` and run the command again. Until then Studio refuses the outdated copy.

The fetch leaves Git LFS files as pointers. The projects that read Asset Tooling's LFS assets say so in their READMEs. Pull them after a fetch, and again after changing its pin:

```sh
git -C .producers/asset-tooling lfs install --local
git -C .producers/asset-tooling lfs pull
```

To run against a producer you are editing, pass its checkout with `--workflow-editor`, `--workflow-runner`, `--asset-tooling` or `--worldgen`, and build it yourself. Each run's `workflow.receipt.json` lists the four producers under `producers`: the pinned revision, the revision in use when the project was opened, whether tracked files had local edits (`dirty`) and whether a flag replaced the pinned copy (`override`). A producer that the project does not run has `used: false`.

## Product quality

Run `bun run quality` for the [prioritized issues and reproduction guide](docs/domain/world-building.md#product-quality-backlog). Pass an exported inspection review or a Worldgen benchmark summary to extract Markdown evidence locally. Save the review beside its report and images. The command never posts to GitHub.

## Compare rendered assets and worlds

[Inspect visual changes](docs/visual-inspection.md) across Worldgen captures and producer renders. Compare fixed views, review local differences and step through flight footage with `bun run inspect-world BEFORE AFTER NEW_DIRECTORY`.

## Grow and inspect vegetation

[Generate a woodland and compare foliage](projects/foliage/README.md) with our own Tree and Plant groups. Inspect individual mesh levels, wireframes and collision meshes from a bake or from the tree, bush, ivy and moss kits used in Worldgen.

## Author settlement props

Build a graph from Asset Tooling’s 92 settlement props, change the vegetable-bed crop seed and inspect the resulting textured models together on a one-metre grid. Saved workflows cover a garden and market, interior furniture, and street infrastructure. The inspector includes the normal game bundle, a preview GLB, the replay recipe, descriptor and generation receipt for each selected prop. [Open the settlement workflows and capability inventory](projects/settlement/README.md)

## Build an Outpost house

The Outpost graph connects a house family to roof, porch and layout choices. Asset Tooling assembles the real textured modules. Inspect the result in 3D, hide the roof to see the floor panels, and download the GLB or the complete offline project.

[Set up the pinned producers](#set-up), then point Asset Tooling at its pinned Blender executable. [House workflow, prerequisites and replay](projects/outpost/README.md)

```sh
bun install --frozen-lockfile
bun run producers
ASSET_TOOLING_BLENDER=/path/to/blender bun src/cli.ts studio --project projects/outpost/project.ts \
  --out ../artifacts/outpost --port 4784
```

For a plan-only session, add `--workflow projects/outpost/plan.workflow.json`. This uses the same planner without invoking Blender.

## Lay out field paths

Choose a grid size, layout seed, tile weights and pinned cells. Wave Function Collapse then generates a closed network of farm paths. The rust-kernels `wfc-simple-tiled` solver arranges Asset Tooling's 16 textured field-path tiles by their own connection metadata. The producer composes the layout image, and Studio shows it with each cell's tile code and the inputs needed to replay it. A contradiction or an exhausted solver budget fails the run with the reason. [Field-path workflow, prerequisites and replay](projects/field-path/README.md)

```sh
bun src/cli.ts studio --project projects/field-path/project.ts \
  --wfc-kernel ../rust-kernels/target/release/wfc-simple-tiled --out ../artifacts/field-path --port 4785
```

## Plan a world

Set a world seed, the biomes, the settlement rules and an area, and Worldgen generates its minimap, heightfield and routes. Studio shows the three side by side. No Blender or GPU is needed. [Worldgen workflow, outputs and replay](projects/worldgen/README.md)

```sh
bun src/cli.ts studio --project projects/worldgen/project.ts --out ../artifacts/worldgen --port 4787
```

## Compose Geometry Nodes groups

The hosted Geometry editor can exchange local Blender files. See [Brasswater and Blender exchange](projects/geometry/steampunk/README.md) for the scope of editable graphs, mesh imports and command-line examples.

[Bake rocks, cliffs and terrain with LODs and collision](projects/geometry/README.md#rocks-cliffs-and-terrain)

[Generate houses, trees, vegetation, furniture, streets and terrain with Blender and Infinigen, then preview the meshes in Worldgen](projects/geometry/README.md#world-assets).

[See what a node makes while you change its values](projects/geometry/README.md#preview-a-node-while-you-edit).

Build geometry from the groups in Asset Tooling's reviewed Geometry Nodes library, such as Spiral, Curve to Mesh, Boolean Cut, Scatter on Surface and Instance on Points. The palette offers every group the library can run. A group's inputs are inspector settings and ports. Its geometry ports are typed by the kind of geometry the library declares (mesh, curve, points or instances), and connect only where the kinds fit: the editor refuses a mesh wired into a curve input, and so does a headless bake, before Blender runs. Each node runs in the pinned Blender through Asset Tooling, and an unchanged node is reused from the cache. Select a node after a run to see its geometry, including curves and points, in 3D and download it with its receipt. A graph saved against an older group interface is reported when it is opened, and one saved before ports had kinds is typed with a notice. [Geometry workflow, prerequisites and replay](projects/geometry/README.md)

```sh
ASSET_TOOLING_BLENDER=/path/to/blender bun src/cli.ts studio --project projects/geometry/project.ts \
  --out ../artifacts/geometry --port 4786
```

## Run Greyhaven

[Set up the pinned producers](#set-up) and check out MMORPG beside Studio. The R077 adapter uses the existing MMORPG terrain authoring environment, its fetched assets and the producer’s Blender toolchain. The [R077 generation guide](https://github.com/moenarch-games/mmorpg/blob/agent/r077-wooded-hills/docs/reviews/r077-wooded-hills/README.md) includes the asset and district setup.

From this directory, run:

```sh
bun src/cli.ts studio --project ../mmorpg/web/scripts/r077-workflow/project.ts \
  --workflow-editor .producers/workflow-editor --workflow-runner .producers/workflow-runner \
  --asset-tooling .producers/asset-tooling --out ../artifacts/r077-studio --port 4777
```

Open the local address printed by the command. In the regional graph, **Plan the hamlet** feeds **Fit a kitchen garden**. The garden places one vegetable bed on either side of the path for each selected pair. Bake the district and choose **Vegetable beds** or **Garden gate** in its viewer. Save the graph to keep your choices.

Use `editor` instead of `studio` to export an offline editor into the output directory. Use `bake --workflow path/to/workflow.json` for headless replay. The project selects its own default graph and publishes its own completed run after verification.

## Compare variations

Open **Variations** above the graph, add the settings you want to vary, and give each a list such as `77, 78, 79` or an inclusive range such as `0..10:2.5`. Studio bakes every combination, up to 16 runs, as ordinary verified runs. **Compare variations** opens a grid of the viewers with linked cameras and a table of the varied values and each project’s metrics. Columns that are the same in every finished variation are dimmed. Select **Use these values** to open a variation’s graph in the editor and save it.

The same batch runs headlessly. Each `--vary` names a node ID and a setting path:

```sh
bun src/cli.ts bake --project projects/outpost/project.ts --vary house.family=long-house,hall-house --vary layout.layoutSeed=7..9
```

Every variation is compiled before anything bakes, so one invalid value, a setting fed by a connection or more than 16 combinations rejects the whole batch. A failed variation is recorded and the others continue. Variations bake one at a time unless the project declares `maxConcurrentBakes` and you pass `--concurrency`. The batch manifest is saved as `out/batches/<id>.json`, and `/studio/compare?batch=<id>` shows it in the local studio, including batches baked from the command line.

## Project boundary

A local adapter exports `openProject(options, studioRoot)` and optionally an `options` table for project-specific CLI flags. It supplies the default workflow path, output directory, document-size limit and these functions:

| Function | Responsibility |
| --- | --- |
| `compile(text)` | Validate a saved document and compile it for the project. Its result includes the restored document file as `file`. |
| `author(file)` | Render the project’s editor. The shared author embeds the project’s node templates, graph and presentation in Workflow Editor’s workbench. |
| `bake(compiled, id, onEvent)` | Execute the graph with the producer, verify its outputs, and publish the run under `out/runs/<id>`. |
| `completed(id)` | Return the verified viewer, receipt and downloadable artifact URLs for a finished run. This also restores runs after restarting the host. |
| `offline(id, products)` | Optionally package the project’s verified offline distribution. |
| `metrics(id)` | Optionally return up to 32 flat values, such as triangle counts or areas, for the variation comparison table. |
| `preview(text, nodeId, { signal, notify })` | Optionally make one node of the workflow in `text`, and what it depends on, for the editor's preview pane. `notify(text)` says what is happening; `signal` gives the request up when a newer one arrives. It returns `{ node, description, outputs, steps }`: each output with the addresses of its files under `/previews/`, each step with how its node was made. With it the project also gives `previews`, the directory those files are in (outside `runs/`), and `previewViewer()`, the page the pane embeds to draw them. A project without `preview` shows no pane. |
| `publish(id, { release, dryRun }, onEvent)` | Optionally hand a verified run to its producer's release, or build its archive without publishing. `publish --run <run> --release <name> [--dry-run]` calls it. The [Geometry project](projects/geometry/README.md#publish-a-run-as-its-kits-release) has one. |

A viewer embedded in the comparison page links its camera by posting `{ type: 'procgen-studio:camera', position, target }` to its parent after the person moves the camera, and by applying `{ type: 'procgen-studio:set-camera', position, target }`. Viewers built on the shared model stage do this already; [`src/model-viewer/camera-link.ts`](src/model-viewer/camera-link.ts) implements the protocol for other OrbitControls viewers.

The preview pane asks with `POST /api/preview` (`{ workflow, node, pane }`) and reads lines of JSON: `{ phase }` while the project works, then `{ result }`, `{ error }` or `{ superseded: true }`. A newer request from the same pane gives the older one up. The pane posts `{ type: 'procgen-studio:preview-show', id, outputs }` to the viewer page, which answers `procgen-studio:preview-shown` once the picture is drawn, or `procgen-studio:preview-failed`. Set `previewAction` in the project's presentation to offer the pane.

A project catalog may also export `reviewDocument(document)`, which returns messages that the editor shows when a graph is opened, and `knownKind(kind)`, which accepts saved node kinds beyond its templates. The Geometry catalog uses both to report changed group interfaces. With the `nodeViewerAction` presentation text, the editor adds a link for the selected node that opens the run's viewer at `#node=<id>`.

### Run a project in the page

A project whose producer also builds for the browser can run its graphs without the local server, as [Worldgen](projects/worldgen/README.md#run-it-in-a-browser) does on Pages. To add one:

1. Keep the project's graph checks, run and viewer free of Node and Bun, so that the adapter and the page share them. Worldgen's are in [`graph.ts`](projects/worldgen/graph.ts), [`world.ts`](projects/worldgen/world.ts) and [`viewer.ts`](projects/worldgen/viewer.ts).
2. Write a worker that calls `serveRuns` from [`src/page-run.ts`](src/page-run.ts). It gets the saved graph's text and returns the run's files. The viewer links to them with `linkTo`.
3. Bundle the worker with `bundleWorker` and give the editor its address as the presentation's `runInPage`. **Run workflow** and **Cancel run** then use the worker, and **Results** has the viewer and the downloads.
4. Compare its files with the local adapter's, as [`test/worldgen-page.integration.ts`](test/worldgen-page.integration.ts) does.

Such a run lives in the tab. It has no receipt, cannot be restored and offers no variations.

The Studio owns its local HTTP interface, run controls, artifact delivery and shared workbench. Workflow Editor owns DAG authoring and persistence. Workflow Runner executes the graph. Producers supply the mathematics and assets. The game owns its regional placement, gameplay and acceptance decisions. Production Studio retains its review and approval process.

## Verification

Run `bun run typecheck` to check every source file and test against strict TypeScript settings. It reads the types of the pinned Workflow Editor and Workflow Runner, so fetch them first with `bun run producers workflow-editor workflow-runner`. What an adapter gives the Studio is described in [`src/project.ts`](src/project.ts). `bun test` itself checks no types.

After building the guide and copying its stylesheet, run `heavy --gpu bun test/guide.browser.ts` with Playwright available (or set `PLAYWRIGHT_MODULE` to its absolute entry point). This exercises filtering, deep links, mobile layout and screenshots.

Run `bun test` from this checkout. The editor integration tests use the pinned Workflow Editor and Workflow Runner from `bun run producers`, or the checkouts selected by `WORKFLOW_EDITOR_TEST_DIR` and `WORKFLOW_RUNNER_TEST_DIR`. The server tests use a small independent project to exercise submission, concurrency, restart and artifact delivery over HTTP. Real producer integrations run only when invoked explicitly, for example `bun test ./test/field-path.integration.ts` (see each project's README).

### Run the real integrations every night

Hosted CI runs no producer. A systemd timer on the local Linux machine runs the real integrations instead, at 02:00 or at the next start if the machine was off. It works in a clone of its own, which it updates to `main` first, so it tests the pins that are merged. The machine needs Bun, [Rust](https://rustup.rs/), Git LFS, [uv](https://docs.astral.sh/uv/), KTX-Software's `ktx`, an authenticated `gh` and `heavy`, the shared machine's GPU lock.

```sh
git clone https://github.com/moritzbrantner/procgen-studio ~/.local/share/procgen-integration
cd ~/.local/share/procgen-integration
install -D -m 644 -t ~/.config/systemd/user scripts/systemd/procgen-integration.{service,timer}
systemctl --user daemon-reload
systemctl --user enable --now procgen-integration.timer
systemctl --user list-timers procgen-integration.timer
```

Repeat the last four commands after a change to the unit files.

To run it once by hand, use one of these:

```sh
bun run integration                                    # every integration, in any checkout
bun run integration bake warm                          # only these test files
systemctl --user start procgen-integration.service     # exactly what the timer does
```

The first run downloads about 3 GB: the producers, the world sources, the Infinigen environment, the rock scans and Asset Tooling's pinned Blender. Each test file then runs under `heavy --gpu`, one after the other.

The run prints each test with `pass`, `fail` or `skip`, then `PASS` or `FAIL` for its file. A skipped test or a file without tests counts as a failure. `artifacts/integration/<time>/` holds `summary.txt` and one log per test file. After a failure the timer's run opens the issue "Nightly producer integrations fail", or comments on it while it is open, with the failing tests and the revisions. Close the issue once it is fixed. By hand, add `--report` to do the same. If the unit fails before the script starts, for example without a network, only `journalctl --user -u procgen-integration` shows it.

A new `test/*.integration.ts` is included without further setup. It has to be a `bun test` file that needs no arguments, which `bun test ./test/integration.test.ts` checks. A script that checks a kit or library someone built, and so takes its paths as arguments, is named `test/*.check.ts` and is run by hand, as the [Steampunk README](projects/geometry/steampunk/README.md) shows. Two integrations are left out because `bun run producers` does not fetch what they read: `field-path` needs the rust-kernels solver and `foliage` needs Worldgen's fetched kits. Set them up as their READMEs say and name them to run them, for example `bun run integration field-path`.

The shared workbench is derived from the MIT-licensed MMORPG regional editor. See [LICENSE](LICENSE).

## Publish a showcase snapshot

Pages combines an archive of three 3D viewers with project graphs, plan outputs and inspection images. The [showcase release](https://github.com/moritzbrantner/procgen-studio/releases/tag/pages-showcase-v1) records the revisions of the three viewers. To prepare a new release, run `bash scripts/pack-showcase.sh R077_RUN FURNITURE_RUN OUTPOST_RUN COVER_DIR OUTPUT.tar.gz` on verified runs. The cover directory supplies `greyhaven.jpg`, `furniture.jpg` and `house.jpg` from the corresponding viewers. Publish the archive as `showcase.tar.gz` under the new versioned tag and update the release tag in the Pages workflow and the checksum in [site/showcase.sha256](site/showcase.sha256).

Build the gallery from that archive with the pinned Workflow Editor, Workflow Runner and Worldgen. This needs Rust with its `wasm32-unknown-unknown` target and [wasm-pack](https://drager.github.io/wasm-pack/). No Blender or live producer service is needed to serve the site.

```sh
bun install --frozen-lockfile
bun run producers workflow-editor workflow-runner worldgen
mkdir -p artifacts/showcase
gh release download pages-showcase-v1 --pattern showcase.tar.gz -D artifacts
(cd artifacts && sha256sum --check ../site/showcase.sha256 && tar xf showcase.tar.gz -C showcase)
bun scripts/pages.ts artifacts/showcase
bun test test/pages.test.ts
heavy --gpu bun test/pages.browser.ts
```

The browser check uses Playwright Chromium and resolves the built files under the Pages project path. It writes screenshots to `artifacts/screenshots/`. Use the GPU lock on a shared machine. The gallery is in `dist/pages/`.

- To add a comparison, pair the named project workflow with its review images and captions in [the gallery](site/gallery.ts). Geometry uses the same offline graph editor as local Studio. The oak pictures come from a saved foliage inspection. Opening its graph locally selects the installed tree kit.
- To add a pair of seed examples, register the project’s viewer, editor and public files in [the plan list](site/plans.ts). Put the two completed runs under `site/runs/PROJECT` and `site/runs/PROJECT-alt`, each with its own `workflow.json`. Omit machine paths such as `kernel.binary` and `producer.checkout`. The build checks the graph seed against each result.
- The forest comparison uses the regular Studio inspector on the two matched captures in `site/forest`. Brasswater shows the [street, interior and hardware renders](projects/geometry/steampunk/README.md#build-and-extend) as WebP files without workstation metadata. The linked editor reads the same assembly lists as the local library.
- To refresh [the offline palette](site/geometry.json), run `bun run producers asset-tooling`, set `ASSET_TOOLING_BLENDER` to the pinned Blender executable, then run `heavy --gpu bun scripts/pages-catalog.ts`. Check the editors for changed interfaces and review any library notices before publishing.
