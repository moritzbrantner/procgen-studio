# Outpost house plan example

This project uses Asset Tooling's Outpost house planner through its `plan` CLI; it does not generate a building or require Blender. The graph selects a house family, front entry and floor, then produces a top-down diagram of the returned wall and floor transforms. The diagram is a plan view, not a 3D render. A run also contains the producer's JSON plan, the request recipe, workflow snapshot and receipt.

From the Procgen Studio checkout, with built sibling `workflow-editor` and `workflow-runner` checkouts and an `asset-tooling` checkout containing `scripts/build-outpost-house.ts plan`:

```sh
bun src/cli.mjs studio --project projects/outpost/project.mjs
```

Open the printed local URL, select **Plan an Outpost house**, change the inspector fields and run the workflow. Expand **Generated assets** to download the plan and recipe. The viewer and receipt links are beside it. `editor` writes a standalone authoring page and `bake` runs the saved workflow headlessly; both take the same `--project` option. Use `--out <directory>`, `--workflow <file>`, `--asset-tooling <checkout>`, `--workflow-editor <checkout>`, and `--workflow-runner <checkout>` to override defaults. Sibling checkouts need to be built; Workflow Editor's example stylesheet must also be built.

To exercise the real planner contract in tests:

```sh
OUTPOST_ASSET_TOOLING=/absolute/path/to/asset-tooling bun test projects/outpost/project.test.mjs
```

The adapter requests the canonical Asset Tooling plan and draws its results; house layout and validation remain in Asset Tooling. No game repository or game assets are required.
