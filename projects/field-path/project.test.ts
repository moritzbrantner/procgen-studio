// Compiles saved field-path documents with the pinned Workflow Editor and Workflow Runner (like Outpost's
// project test). Baking needs Asset Tooling and the WFC kernel: see test/field-path.integration.ts.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expandVariations } from '../../src/variations.ts';
import { openProject } from './project.ts';
import { pinnedCheckout } from '../../src/producers.ts';
import type { SavedFile, SavedGraph } from '../../test/graph.ts';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));
const studio = resolve(import.meta.dir, '../..');

test('compiles the saved graph and refuses broken wiring, settings and missing prerequisites', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-field-path-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner,
      'asset-tooling': join(out, 'no-asset-tooling'), 'wfc-kernel': join(out, 'no-kernel') }, studio);
    const saved: SavedFile = JSON.parse(await readFile(project.workflow, 'utf8'));
    const compiled = project.compile(JSON.stringify(saved));
    expect(compiled.settings.layout.pins).toEqual([{ x: 2, y: 2, tile: 'path.1111' }]);
    expect(compiled.settings.family.variant).toBe('farm-track');
    const edit = (change: (doc: SavedGraph) => void) => { const copy = structuredClone(saved); change(copy.document); return JSON.stringify(copy); };
    expect(() => project.compile(edit(doc => { doc.edges.pop(); }))).toThrow(/Connect the tiles/);
    expect(() => project.compile(edit(doc => { doc.edges[0]!.targetPortId = 'layout'; }))).toThrow();
    expect(() => project.compile(edit(doc => { doc.nodes.push({ ...doc.nodes[1]!, id: 'second' }); }))).toThrow(/Use one Collapse a tile layout/);
    expect(() => project.compile(edit(doc => { doc.nodes[1]!.data.pins.push({ x: 2, y: 2, tile: 'path.0000' }); }))).toThrow(/pinned twice/);
    expect(() => project.compile(edit(doc => { doc.nodes[2]!.data = { scale: 2 }; }))).toThrow(/no settings/);
    expect(() => project.compile(edit(doc => { doc.nodes[1]!.outputs = []; }))).toThrow(/Invalid ports/);
    // The seed varies as an ordinary setting of the saved graph; every variation compiles before anything bakes.
    const { variations } = expandVariations(saved, [{ key: 'layout.seed', values: '1..3' }]);
    expect(variations.map(variation => project.compile(JSON.stringify(variation.file)).settings.layout.seed)).toEqual([1, 2, 3]);
    // Without the kernel or the producer, a bake fails before anything is published.
    await expect(project.bake(compiled, crypto.randomUUID())).rejects.toThrow(/WFC kernel .* is missing|no field-path family/);
    expect(await project.completed('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  } finally { await rm(out, { recursive: true, force: true }); }
});
