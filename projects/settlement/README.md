# Settlement prop workbench

The graph palette reads Asset Tooling’s catalogue when Studio starts. Connect the assets you want to **Inspect generated props**, run the workflow, and open the inspector. Use **Gameplay scale** to compare assets at the same camera distance over a one-metre grid. **Fit model** gives each prop a close view. Select **Materials** to inspect the materials loaded from its GLB.

![A market crate and footbridge at the same camera distance on a one-metre grid](review/gameplay-scale.jpg)

## Start and replay

Install Studio dependencies with `bun install --frozen-lockfile`. Use sibling checkouts of Workflow Editor (build its distribution and example stylesheet), Workflow Runner (build its distribution), and Asset Tooling with Git LFS assets, its pinned Blender/toolchain and the selected-prop catalogue command. The producer uses Linux `flock` for concurrent access to each prop workspace. [Asset Tooling setup and producer contract](https://github.com/moritzbrantner/asset-tooling/blob/feature/settlement-prop-catalog/docs/settlement-props.md)

```sh
export ASSET_TOOLING_BLENDER=/path/to/blender
bun src/cli.mjs studio --project projects/settlement/project.mjs \
  --asset-tooling ../asset-tooling --out ../artifacts/settlement --port 4785
```

Open the printed address, select **Vegetable Bed**, change **Crop seed**, and click **Apply**. **Save workflow** preserves edits. **Run workflow** executes the connected nodes. Nodes left disconnected stay available on the canvas. **Cancel run** stops an active settlement build. A completed run can be reopened by its run URL.

| Saved workflow | Connected producers |
| --- | --- |
| [Garden and market](workflow.json) | Vegetable bed, crate, bench |
| [Furniture](furniture.workflow.json) | Bed, table, chair |
| [Parametric furniture](parametric-furniture.workflow.json) | Table with runner, long table, plank bench, plank stool |
| [Market and crossings](market.workflow.json) | Crate, barrel, bench, stall, lantern post, footbridge, fence |

Use **Open workflow** to import an example or your own file. Open **Parametric furniture**, select **Table with runner**, and edit **Length (m)**, **Top planks**, or **Woven runner** in the inspector. Click **Apply**, then **Run workflow**. Open **Inspect generated props** to compare the two tables at the same camera distance with **Gameplay scale**. The bench and stool expose the same timber controls with ranges suited to their frames. Adding a table, bench, or stool from the catalogue starts with its parametric defaults. Existing nodes with empty settings generate their curated shapes until you apply a furniture setting.

For headless generation of the same comparison:

```sh
bun src/cli.mjs bake --project projects/settlement/project.mjs \
  --asset-tooling ../asset-tooling --out ../artifacts/settlement \
  --workflow projects/settlement/parametric-furniture.workflow.json
```

Both entry points use the same compiler, runner, producer and verifier. Reuse the output directory to reuse the producer cache. An optional `--producer-workspace DIR` shares a cache across output directories. Each completed run has an independent copy of its outputs. To move it offline, copy the complete run directory and open `explore.html`.

## Capability inventory

The `settlement-prop-catalog-v1` producer command returns every buildable asset, its family, triangle budget and parameter schema. From Asset Tooling:

```sh
bun scripts/build-settlement-props.ts catalog
bun scripts/build-settlement-props.ts --prop chair --out ../artifacts/chair
```

| Scope | Evidence and meaning |
| --- | --- |
| Available in this adapter | All 92 canonical entries appear as graph nodes and as searchable catalogue rows: 54 dressing, 20 street and 18 market. Vegetable bed exposes integer `cropSeed`. Table, bench, and stool expose timber seed, dimensions, plank count, plank and frame thickness, leg taper, and feet splay. Tables also support a woven runner. |
| Generated in this run | A connected node produced or reused a verified Blender result. Its row has a textured model and downloads. The four shipped graphs exercise 12 distinct prop IDs. |
| Executable and unused in this run | A catalogue member without a connected node appears as executable. Other catalogue members are available beyond the shipped examples. Select and connect one to generate it. |
| Placement in R077 | The regional workflow generates vegetable beds and haystacks. Its accepted scene also instances published models, including a fence, fingerpost, cart, crate stack, firewood, log stack, stall awning, wheelbarrow and lantern post. Their presence in the region is placement evidence. The settlement workbench can independently generate those props. [Regional integration and evidence](https://github.com/moenarch-games/mmorpg/pull/1847) |
| Unsupported by the settlement adapter | Furniture dimensions outside the selected prop's range, custom materials, unknown asset IDs, and producers outside the settlement catalogue. Invalid graph settings fail compilation. The standalone Outpost project owns its house planner and model output. |

**Inspect generated props** compares generated models at their authored dimensions. The preview GLB embeds the material textures before the producer encodes the game bundle’s KTX2 resources. **Bundle** downloads that normal game tar. **Recipe** records the replay request and source digests. **Descriptor** includes measured bounds, family and semantic metadata. **Provenance** is the Blender generation receipt. The run receipt connects the checksums, model, input lineage, producer revision and cache decision. A warm replay can reuse Blender output while reassembling the bundle. Publishing a release, approving an asset and placing it in a region remain separate operations.

## Verify

`bun test` exercises catalogue parsing, invalid graphs, cancellation, corrupted inputs and output restoration, and host delivery. For the real browser-to-headless check, supply a Playwright installation with Chromium, the producer checkout and its Blender. The check cold-builds the default graph after editing the seed, inspects the generated meshes, downloads 15 files and compares them with their headless replay.

```sh
SETTLEMENT_ASSET_TOOLING=../asset-tooling PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
  bun test/settlement.browser.mjs
```

## Related work

Asset Tooling owns asset recipes and their catalogue. Further work on rocks, cliffs and terrain detail uses its nature and high-to-low producers. Vegetation work extends the nature workbench. [Authoring foundations #1041](https://github.com/moritzbrantner/asset-tooling/issues/1041) · [Nature assets #1013](https://github.com/moritzbrantner/asset-tooling/issues/1013) · [Nature workbench #1014](https://github.com/moritzbrantner/asset-tooling/issues/1014) · [High-to-low #1029](https://github.com/moritzbrantner/asset-tooling/issues/1029)

Architectural composition uses the existing house workbench and Layout Lab solvers. Studio uses the shared graph authoring and execution systems. [House workbench #1089](https://github.com/moritzbrantner/asset-tooling/issues/1089) · [Layout Lab #147](https://github.com/moritzbrantner/layout-lab/pull/147) · [#148](https://github.com/moritzbrantner/layout-lab/pull/148) · [#149](https://github.com/moritzbrantner/layout-lab/pull/149) · [Shared UI #151](https://github.com/moritzbrantner/ui/issues/151)
