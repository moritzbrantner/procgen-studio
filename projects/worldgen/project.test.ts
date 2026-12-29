// Compiles saved Worldgen graphs with the pinned Workflow Editor and Workflow Runner. Running them needs Worldgen: see
// test/worldgen.integration.ts.
import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pinnedCheckout } from '../../src/producers.ts';
import { expandVariations } from '../../src/variations.ts';
import { sources } from './catalog.ts';
import { openProject } from './project.ts';
import type { SavedFile, SavedGraph } from '../../test/graph.ts';

const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));

test('compiles the saved graph and refuses broken wiring, settings and a checkout without the command', async () => {
  const out = await mkdtemp(join(tmpdir(), 'procgen-worldgen-'));
  try {
    const project = await openProject({ out, 'workflow-editor': editor, 'workflow-runner': runner, worldgen: join(out, 'no-worldgen') }, resolve(import.meta.dir, '../..'));
    const saved: SavedFile = JSON.parse(await readFile(project.workflow, 'utf8'));
    const compiled = project.compile(JSON.stringify(saved));
    expect(compiled.fields).toEqual({ 'worldgen.seed': { seed: 'green hills' },
      'worldgen.biomes': { biomes: sources.find(({ template }) => template.kind === 'worldgen.biomes')!.template.data }, 'worldgen.settlements': { settlements: { density: 1, rules: {} } },
      'worldgen.plan': { area: { centre: [0, 0], halfExtent: 800 }, metresPerPixel: 2 } });
    const edit = (change: (doc: SavedGraph) => void) => { const copy = structuredClone(saved); change(copy.document); return JSON.stringify(copy); };
    const world = (doc: SavedGraph) => doc.nodes.find(node => node.id === 'world')!;
    expect(() => project.compile(edit(doc => { doc.edges.pop(); }))).toThrow('Connect Seed, Biome and Settlement Rules to World Plan');
    expect(() => project.compile(edit(doc => { doc.edges[0]!.targetPortId = 'settlements'; }))).toThrow();
    expect(() => project.compile(edit(doc => { doc.nodes.push({ ...doc.nodes[0]!, id: 'second' }); }))).toThrow('Use one Seed node');
    expect(() => project.compile(edit(doc => { world(doc).outputs.pop(); }))).toThrow('Invalid ports on World Plan');
    expect(() => project.compile(edit(doc => { world(doc).data.halfExtent = '800'; }))).toThrow('halfExtent must be a number');
    const { variations } = expandVariations(saved, [{ key: 'seed.seed', values: 'green hills, blue lake' }, { key: 'settlements.density', values: '0..1' }]);
    expect(variations.map(({ file }) => project.compile(JSON.stringify(file)).fields['worldgen.seed']!.seed)).toEqual(['green hills', 'green hills', 'blue lake', 'blue lake']);
    await expect(project.bake(compiled, crypto.randomUUID())).rejects.toThrow('has no worldgen-studio command');
    expect(await project.completed('00000000-0000-4000-8000-000000000000')).toBeUndefined();
  } finally { await rm(out, { recursive: true, force: true }); }
});
