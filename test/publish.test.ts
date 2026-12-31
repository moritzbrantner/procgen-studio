// Studio's side of a publish, against a small stand-in for Asset Tooling and for `gh`: what is refused, what is asked of
// the producer and GitHub, and the reported difference. test/publish.integration.ts builds the real kit.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { changedFiles, changedSteps, publishRun, type PublishOptions } from '../projects/geometry/publish.ts';

const root = resolve(import.meta.dir, '..');
const PIECES = ['outcrop-1-baked', 'outcrop-2-baked', 'ledge-baked'];
const id = '11111111-2222-4333-8444-555555555555';
const environment = { PATH: process.env.PATH, ASSET_TOOLING_BLENDER: process.env.ASSET_TOOLING_BLENDER };
const graph = (seeds: readonly (number | null)[], extra: { id: string; seed: number }[] = []) => JSON.stringify({ nodes: [...PIECES.map((piece, i) => ({ id: piece, seed: seeds[i] })), ...extra].filter(node => node.seed !== null) });
const saved = graph([1, 2, 3]);
let temp: string, assets: string, out: string, notes: string[];

const files = {
  'src/geometry-graph.ts': `
    export const parseGeometryGraph = text => JSON.parse(text);
    export const geometryGraphSteps = (graph, ids) => ids.map(id => {
      const node = graph.nodes.find(item => item.id === id);
      if (!node) throw new Error('the graph has no node ' + id);
      return { id, values: { Seed: node.seed } };
    });`,
  'scripts/prepare-release.ts': `
    export const loadConsumers = async () => [{ repo: 'games/one', release: 'limestone-rocks' }, { repo: 'games/two', release: 'other' }];
    export const findConsumers = (all, release) => ({ pinned: [], renovate: [], unpinned: all.filter(item => item.release === release) });
    export const readArtifacts = async () => ({ tar: 'limestone-rocks.kit.tar' });`,
  'scripts/repeatable-blender.ts': 'export const writeLauncher = async (blender, path) => path;',
  // The kit: one file for each piece of the graph in this copy, one that never changes, and a working folder.
  'scripts/publish-release.ts': `
    import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    const [action, release, dir, flag] = process.argv.slice(2);
    if (action === 'publish') { if (flag !== '--dry-run') process.exit(3); console.log('own dry run of ' + release); process.exit(0); }
    const { nodes } = JSON.parse(readFileSync(import.meta.dir + '/../adapters/blender/limestone-rocks.workflow.json', 'utf8'));
    mkdirSync(dir + '/bundle/scenes', { recursive: true });
    writeFileSync(dir + '/bundle/manifest.json', '{}');
    for (const { id, seed } of nodes) writeFileSync(dir + '/bundle/scenes/' + id, String(seed));
    writeFileSync(dir + '/lineage.json', '{}');
    process.exit(Bun.spawnSync(['tar', '--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner', '-cf', dir + '/' + release + '.kit.tar', '-C', dir + '/bundle', '.']).exitCode);`,
  'adapters/blender/limestone-rocks.workflow.json': saved,
  'assets/scan.jpg': 'scan',
};
// Answers from the live graph and archive, and writes down every call.
const gh = `#!/bin/sh
echo "$@" >> "$STUB/gh.log"
case "$1 $2" in
  "api -H") cat "$STUB/live.json" ;;
  "release download") while [ "$1" != --dir ]; do shift; done; cp "$STUB/live.tar" "$2/limestone-rocks.kit.tar" ;;
  "workflow run") ;;
  *) exit 1 ;;
esac
`;
const calls = async () => existsSync(join(temp, 'gh.log')) ? (await readFile(join(temp, 'gh.log'), 'utf8')).trim().split('\n') : [];
const publish = (text: string, options: Partial<PublishOptions> = {}) => publishRun({ assets, repository: 'https://github.com/someone/asset-tooling', release: 'limestone-rocks',
  id, text, out, dryRun: true, notify: line => notes.push(line), ...options });

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'publish-'));
  assets = join(temp, 'asset-tooling');
  out = join(temp, 'out');
  for (const [path, text] of Object.entries(files)) await Bun.write(join(assets, path), text);
  await mkdir(join(assets, 'node_modules'));
  expect(Bun.spawnSync(['git', 'init', '--quiet'], { cwd: assets }).exitCode).toBe(0);
  await mkdir(join(temp, 'bin'));
  for (const [name, text] of [['gh', gh], ['blender', '#!/bin/sh\n']] as const) {
    await writeFile(join(temp, 'bin', name), text);
    await chmod(join(temp, 'bin', name), 0o755);
  }
  await writeFile(join(temp, 'live.json'), saved);
  process.env.PATH = join(temp, 'bin') + ':' + environment.PATH;
  process.env.ASSET_TOOLING_BLENDER = join(temp, 'bin/blender');
  process.env.STUB = temp;
  const live = Bun.spawnSync([process.execPath, join(assets, 'scripts/publish-release.ts'), 'build', 'limestone-rocks', join(temp, 'live')]);
  expect(live.exitCode).toBe(0);
  await Bun.write(join(temp, 'live.tar'), Bun.file(join(temp, 'live/limestone-rocks.kit.tar')));
});
beforeEach(async () => { notes = []; await rm(join(temp, 'gh.log'), { force: true }); });
afterAll(async () => {
  delete process.env.STUB;
  for (const [name, value] of Object.entries(environment)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  await rm(temp, { recursive: true, force: true });
});

test('a dry run of the merged graph gives the live archive and uploads nothing', async () => {
  const archive = await publish(saved);
  expect(archive).toBe(join(out, 'releases', id, 'limestone-rocks/limestone-rocks.kit.tar'));
  expect(Buffer.compare(await readFile(archive), await readFile(join(temp, 'live.tar')))).toBe(0);
  expect((await readdir(resolve(archive, '..'))).sort()).toEqual(['limestone-rocks.kit.tar', 'lineage.json']);
  expect(notes).toContain('Release: limestone-rocks of someone/asset-tooling');
  expect(notes).toContain('Consumers: games/one (loads the live release)');
  expect(notes).toContain('No difference: publishing it would change nothing');
  expect((await calls()).map(line => line.split(' ').slice(0, 2).join(' '))).toEqual(['api -H', 'release download']);
  expect(await readdir(out)).toEqual(['releases']);
});

test('a dry run of another seed names the files it changes, and leaves the producer\'s graph alone', async () => {
  await publish(graph([1, 2, 6111], [{ id: 'atlas', seed: 0 }]));
  expect(notes).toContain('Not part of limestone-rocks, the kit does these steps itself: atlas');
  expect(notes.find(line => line.includes('differs from this run'))).toMatch(/in ledge-baked\..*pull request/);
  expect(notes).toContain('  changed: scenes/ledge-baked');
  expect(notes).toContain('  added: scenes/atlas');
  expect(notes).toContain('Files changed: 1, added: 1, removed: 0');
  expect(await readFile(join(assets, 'adapters/blender/limestone-rocks.workflow.json'), 'utf8')).toBe(saved);
});

test('a run of the merged graph starts the producer\'s own publish once', async () => {
  expect(await publish(saved, { dryRun: false })).toBe('https://github.com/someone/asset-tooling/actions/workflows/publish-releases.yml');
  expect((await calls()).slice(1)).toEqual(['workflow run publish-releases.yml --repo someone/asset-tooling --ref main -f release=limestone-rocks']);
});

test('a run without a piece, an unmerged graph and an unknown release are refused and start nothing', async () => {
  const missing = graph([1, 2, null]);
  for (const dryRun of [true, false]) await expect(publish(missing, { dryRun })).rejects.toThrow('cannot become limestone-rocks: the graph has no node ledge-baked');
  await expect(publish(saved, { release: 'limestone-rocks-v2' })).rejects.toThrow('Choose from limestone-rocks');
  expect(await calls()).toEqual([]);
  await expect(publish(graph([1, 5, 3]), { dryRun: false })).rejects.toThrow(/differs from this run in outcrop-2-baked\./);
  expect((await calls()).filter(line => line.startsWith('workflow'))).toEqual([]);
});

test('differences are found by node and by file, whatever their order', () => {
  const [a, b, c] = [{ id: 'a', values: { Seed: 1, Bury: 2 } }, { id: 'b', values: {} }, { id: 'c', values: {} }];
  expect(changedSteps([a, b], [b, { id: 'a', values: { Bury: 2, Seed: 1 } } as typeof a])).toEqual([]);
  expect(changedSteps([a, b], [{ id: 'a', values: { Seed: 2, Bury: 2 } } as typeof a, c])).toEqual(['a', 'b', 'c']);
  expect(changedFiles(new Map([['x', '1'], ['y', '1'], ['z', '1']]), new Map([['x', '1'], ['y', '2'], ['w', '1']])))
    .toEqual({ changed: ['y'], added: ['w'], removed: ['z'] });
});

test('the command line asks for a run and a release, and only a project with releases publishes', () => {
  const cli = (...args: string[]) => Bun.spawnSync([process.execPath, join(root, 'src/cli.ts'), 'publish', ...args], { cwd: root });
  const missing = cli('--project', 'projects/geometry/project.ts', '--run', id);
  expect(missing.exitCode).not.toBe(0);
  expect(missing.stderr.toString()).toContain('publish needs --run and --release');
  const other = join(temp, 'project.ts');
  Bun.spawnSync(['sh', '-c', `echo 'export const openProject = async () => ({});' > "${other}"`]);
  expect(cli('--project', other, '--run', id, '--release', 'x').stderr.toString()).toContain('This project publishes no releases');
});
