# Procedural Generation Studio

Open a procedural graph, edit its parameters, run it against its producer, then inspect or download the result. The same project adapter runs in a browser workbench or from the command line. The Studio can also export the editor as a self-contained HTML file.

[Open the published Studio showcase](https://moritzbrantner.github.io/procgen-studio/) to explore the generated Greyhaven district, Outpost longhouse and cottage furniture. The static workflow editors save editable graph files for replay in the local Studio.

## Author settlement props

Build a graph from Asset Tooling’s 92 settlement props, change the vegetable-bed crop seed and inspect the resulting textured models together on a one-metre grid. Saved workflows cover a garden and market, interior furniture, and street infrastructure. The inspector includes the normal game bundle, a preview GLB, the replay recipe, descriptor and generation receipt for each selected prop. [Open the settlement workflows and capability inventory](projects/settlement/README.md)

## Build an Outpost house

The Outpost graph connects a house family to roof, porch and layout choices. Asset Tooling assembles the real textured modules. Inspect the result in 3D, hide the roof to see the floor panels, and download the GLB or the complete offline project.

Install Studio dependencies and use built sibling Workflow Editor and Workflow Runner checkouts. Point Asset Tooling at its pinned Blender executable. [House workflow, prerequisites and replay](projects/outpost/README.md)

```sh
bun install --frozen-lockfile
ASSET_TOOLING_BLENDER=/path/to/blender bun src/cli.mjs studio --project projects/outpost/project.mjs \
  --asset-tooling ../asset-tooling --out ../artifacts/outpost --port 4784
```

For a plan-only session, add `--workflow projects/outpost/plan.workflow.json`. This uses the same planner without invoking Blender.

## Run Greyhaven

Use Bun and working checkouts of Workflow Editor, Workflow Runner, Asset Tooling and MMORPG. The R077 adapter uses the existing MMORPG terrain authoring environment, its fetched assets and the producer’s Blender toolchain. Build Workflow Editor’s distribution and example stylesheet and Workflow Runner’s distribution in their own checkouts. The [R077 generation guide](https://github.com/moenarch-games/mmorpg/blob/agent/r077-wooded-hills/docs/reviews/r077-wooded-hills/README.md) includes the asset and district setup.

From this directory, with those repositories checked out alongside it, run:

```sh
bun src/cli.mjs studio --project ../mmorpg/web/scripts/r077-workflow/project.mjs \
  --workflow-editor ../workflow-editor --workflow-runner ../workflow-runner \
  --asset-tooling ../asset-tooling --out ../artifacts/r077-studio --port 4777
```

Open the local address printed by the command. In the regional graph, **Plan the hamlet** feeds **Fit a kitchen garden**. The garden places one vegetable bed on either side of the path for each selected pair. Bake the district and choose **Vegetable beds** or **Garden gate** in its viewer. Save the graph to keep your choices.

Use `editor` instead of `studio` to export an offline editor into the output directory. Use `bake --workflow path/to/workflow.json` for headless replay. The project selects its own default graph and publishes its own completed run after verification.

## Project boundary

A local adapter exports `openProject(options, studioRoot)` and optionally an `options` table for project-specific CLI flags. It supplies the default workflow path, output directory, document-size limit and these functions:

| Function | Responsibility |
| --- | --- |
| `compile(text)` | Validate a saved document and compile it for the project. Its result includes the restored document file as `file`. |
| `author(file)` | Render the project’s editor. The shared author embeds the project’s node templates, graph and presentation in Workflow Editor’s workbench. |
| `bake(compiled, id, onEvent)` | Execute the graph with the producer, verify its outputs, and publish the run under `out/runs/<id>`. |
| `completed(id)` | Return the verified viewer, receipt and downloadable artifact URLs for a finished run. This also restores runs after restarting the host. |
| `offline(id, products)` | Optionally package the project’s verified offline distribution. |

The Studio owns its local HTTP interface, run controls, artifact delivery and shared workbench. Workflow Editor owns DAG authoring and persistence. Workflow Runner executes the graph. Producers supply the mathematics and assets. The game owns its regional placement, gameplay and acceptance decisions. Production Studio retains its review and approval process.

## Verification

Run `bun test` from this checkout. The editor integration test uses the built sibling Workflow Editor, or the checkout selected by `WORKFLOW_EDITOR_TEST_DIR`. The server tests use a small independent project to exercise submission, concurrency, restart and artifact delivery over HTTP.

The shared workbench is derived from the MIT-licensed MMORPG regional editor. See [LICENSE](LICENSE).

## Publish a showcase snapshot

Pages serves completed runs. The [showcase release](https://github.com/moritzbrantner/procgen-studio/releases/tag/pages-showcase-v1) records their source revisions. To prepare a new release, run `bash scripts/pack-showcase.sh R077_RUN FURNITURE_RUN OUTPOST_RUN COVER_DIR OUTPUT.tar.gz` on verified runs. The cover directory supplies `greyhaven.jpg`, `furniture.jpg` and `house.jpg` from the corresponding viewers. Publish the archive as `showcase.tar.gz` under the new versioned tag and update the release tag in the Pages workflow and the checksum in [site/showcase.sha256](site/showcase.sha256).
