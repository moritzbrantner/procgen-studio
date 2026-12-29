// Explicit acceptance of `publish --dry-run` with the real producer and Blender: a run of the limestone rocks graph has to
// give the archive that Asset Tooling's own build gives at the pinned revision, byte for byte, and a run with another seed
// has to give another one, with the changed files named. It never publishes. It needs the scans of the whole kit
// (`git lfs pull` in asset-tooling, see its docs/limestone-rocks.md#build), `ktx`, an authenticated `gh` and the network:
//
//   ASSET_TOOLING_BLENDER=/abs/blender heavy --gpu bun test ./test/publish.integration.ts
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pinnedCheckout } from '../src/producers.ts';
import type { SavedFile } from './graph.ts';

const root = resolve(import.meta.dir, '..');
const assets = resolve(process.env.GEOMETRY_ASSET_TOOLING ?? pinnedCheckout('asset-tooling'));
const definition = join(assets, 'adapters/blender/limestone-rocks.workflow.json');
const read = (path: string) => Bun.file(path).json();
const node = (graph: SavedFile, id: string) => graph.document.nodes.find(item => item.id === id)!;
let out: string, original: string, run: string;

/** The command a user types. */
async function cli(action: string, ...args: string[]) {
  const child = Bun.spawn([process.execPath, join(root, 'src/cli.ts'), action, '--project', join(root, 'projects/geometry/project.ts'),
    '--asset-tooling', assets, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [status, output, messages] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { status, output: output.trim(), messages };
}
async function bake(name: string, graph: SavedFile) {
  const file = join(out, name + '.json');
  await Bun.write(file, JSON.stringify(graph));
  return cli('bake', '--workflow', file, '--out', out);
}
const publish = (run: string) => cli('publish', '--run', run, '--release', 'limestone-rocks', '--dry-run');

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'publish-run-'));
  original = await readFile(definition, 'utf8');
  const baked = await bake('saved', JSON.parse(original));
  expect(baked.messages + baked.status).toEndWith('0');
  run = baked.output;
}, 3_600_000);
afterAll(() => rm(out, { recursive: true, force: true }));

test('a dry run gives the archive of the producer\'s own build, byte for byte', async () => {
  const dry = await publish(run);
  expect(dry.messages + dry.status).toEndWith('0');
  // The producer's own command on the pinned checkout, with the release build's Blender settings and an empty cache.
  const own = join(out, 'own');
  await mkdir(own);
  const { writeLauncher } = await import(pathToFileURL(join(assets, 'scripts/repeatable-blender.ts')).href);
  const env = { ...process.env, ASSET_TOOLING_BLENDER: await writeLauncher(process.env.ASSET_TOOLING_BLENDER, join(own, 'blender')),
    ASSET_TOOLING_GENERATION_CACHE_DIR: join(own, 'cache') };
  const build = Bun.spawn([process.execPath, 'scripts/build-limestone-rocks.ts', '--out', join(own, 'kit')], { cwd: assets, env, stdout: 2, stderr: 2 });
  expect(await build.exited).toBe(0);
  expect(Buffer.compare(await readFile(dry.output), await readFile(join(own, 'kit/limestone-rocks.kit.tar')))).toBe(0);
  expect(dry.messages).toContain('Release: limestone-rocks of moritzbrantner/asset-tooling');
  expect(dry.messages).toMatch(/Consumers: .*moritzbrantner\/worldgen/);
  expect(dry.messages).toMatch(/Live archive: \d+ bytes, SHA-256 [0-9a-f]{64}/);
  expect(await readFile(definition, 'utf8')).toBe(original);
}, 3_600_000);

test('another seed for the ledge gives another archive, and only the ledge and the shared images differ', async () => {
  const graph: SavedFile = JSON.parse(original);
  node(graph, 'ledge').data.seed = 6111;
  const other = await bake('seed', graph);
  expect(other.messages + other.status).toEndWith('0');
  const dry = await publish(other.output);
  expect(dry.messages + dry.status).toEndWith('0');
  const first = join(out, 'releases', run.split('/').at(-1)!, 'limestone-rocks/limestone-rocks.kit.tar');
  expect(Buffer.compare(await readFile(dry.output), await readFile(first))).not.toBe(0);
  expect(dry.messages).toMatch(/differs from this run in .*ledge/);
  expect(dry.messages).toMatch(/changed: scenes\/limestone-rocks\.kit\.ledge\/default\.gltf/);
  expect(dry.messages).toMatch(/added: resources\/[0-9a-f]{64}\.bin/);
}, 3_600_000);

test('a run without the ledge, and a graph whose levels are in the wrong order, never become an archive', async () => {
  const graph: SavedFile = JSON.parse(original);
  graph.document.nodes = graph.document.nodes.filter(item => !['ledge-baked', 'atlas', 'graded'].includes(item.id));
  const kept = new Set(graph.document.nodes.map(item => item.id));
  graph.document.edges = graph.document.edges.filter(edge => kept.has(edge.sourceNodeId) && kept.has(edge.targetNodeId));
  const short = await bake('short', graph);
  expect(short.messages + short.status).toEndWith('0');
  const refused = await publish(short.output);
  expect(refused.status).not.toBe(0);
  expect(refused.messages).toContain('the graph has no node ledge-baked');
  expect(refused.messages).not.toContain('Build limestone-rocks');
  expect(existsSync(join(out, 'releases', short.output.split('/').at(-1)!))).toBe(false);

  // Check Levels fails the run, so there is no run to publish. The kit's own levels always follow its policy.
  const levels: SavedFile = await read(join(root, 'projects/geometry/limestone-outcrop.workflow.json'));
  for (const edge of levels.document.edges) {
    if (edge.targetNodeId === 'checked') edge.sourcePortId = ({ level_1: 'level_3', level_3: 'level_1' } as Record<string, string>)[edge.sourcePortId] ?? edge.sourcePortId;
  }
  const wrong = await bake('levels', levels);
  expect(wrong.status).not.toBe(0);
  expect(wrong.output).toBe('');
  expect(wrong.messages).toMatch(/Check Levels: .*lod3/);
}, 3_600_000);
