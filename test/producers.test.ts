// The pin file, the fetch command's copies and the receipt entry, on small local Git repositories instead of the real
// producers. test/field-path.integration.ts checks the receipt of a real run.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchProducers, openProducers, pinnedCheckout, type ProducerName } from '../src/producers.ts';

// Worldgen is pinned too, but its build needs Cargo: test/worldgen.integration.ts runs the real one.
const names: ProducerName[] = ['workflow-editor', 'workflow-runner', 'asset-tooling'];
let temp: string, studio: string, pins: Record<ProducerName, { repository: string; revision: string }>;

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(['git', '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

/** Commit `version` to a producer's source repository. Its build copies the version into dist/. */
async function commit(name: ProducerName, version: string, build = 'mkdir -p dist && cp version dist/version') {
  const source = join(temp, 'sources', name);
  await mkdir(source, { recursive: true });
  if (!existsSync(join(source, '.git'))) git(source, 'init', '--quiet');
  await writeFile(join(source, 'package.json'), JSON.stringify({ name, scripts: { build, 'example:build': 'cp version dist/example' } }));
  await writeFile(join(source, '.gitignore'), 'dist/\nnode_modules/\n');
  await writeFile(join(source, 'version'), version);
  git(source, 'add', '.');
  git(source, 'commit', '--quiet', '-m', version);
  return git(source, 'rev-parse', 'HEAD');
}

const pin = async (name: ProducerName, revision: string) => {
  pins[name] = { repository: join(temp, 'sources', name), revision };
  await writeFile(join(studio, 'producers.json'), JSON.stringify(pins));
};
const built = (name: ProducerName, file = 'version') => readFile(join(pinnedCheckout(name, studio), 'dist', file), 'utf8');

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), 'procgen-producers-')));
  studio = join(temp, 'studio');
  await mkdir(studio);
  pins = {} as typeof pins;
  for (const name of names) await pin(name, await commit(name, 'one'));
  await pin('worldgen', '0'.repeat(40));
  await pin('render-engine', '0'.repeat(40));
});
afterAll(() => rm(temp, { recursive: true, force: true }));

test('the pinned copies are fetched and built, and the receipt records their revisions', async () => {
  await expect(openProducers({}, studio)).rejects.toThrow(/workflow-editor is not built at .* bun run producers/);
  await fetchProducers(studio, names);
  expect([await built('workflow-editor'), await built('workflow-editor', 'example'), await built('workflow-runner')]).toEqual(['one', 'one', 'one']);
  const { paths, receipt } = await openProducers({}, studio);
  expect<Record<string, string>>(paths).toEqual(Object.fromEntries(names.map(name => [name, join(studio, '.producers', name)])));
  for (const name of names) {
    const { repository, revision } = pins[name];
    expect(receipt[name]).toEqual({ repository, pinned: revision, revision, dirty: false, override: false, used: true });
  }
});

test('a changed pin is refused until it is fetched, and then changes the recorded revision', async () => {
  const before = pins['workflow-runner'].revision, next = await commit('workflow-runner', 'two');
  await pin('workflow-runner', next);
  await expect(openProducers({}, studio)).rejects.toThrow(`workflow-runner is not built at ${next}`);
  await fetchProducers(studio, names);
  expect(await built('workflow-runner')).toBe('two');
  expect((await openProducers({}, studio)).receipt['workflow-runner']).toMatchObject({ used: true, revision: next });
  expect(next).not.toBe(before);
});

test('another checkout is recorded as an override with its own revision and edits', async () => {
  const path = join(temp, 'sources/asset-tooling'), pinned = pins['asset-tooling'].revision;
  const revision = await commit('asset-tooling', 'local');
  const open = async (value: string) => (await openProducers({ 'asset-tooling': value }, studio)).receipt['asset-tooling'];
  expect(await open(path)).toMatchObject({ pinned, revision, dirty: false, override: true });
  await writeFile(join(path, 'version'), 'edited');
  expect(await open(path)).toMatchObject({ revision, dirty: true, override: true });
  // Naming the pinned copy is no override. A directory that is no checkout has no revision, even inside another one.
  expect(await open(pinnedCheckout('asset-tooling', studio))).toMatchObject({ revision: pinned, override: false });
  await mkdir(join(path, 'nested'));
  expect(await open(join(path, 'nested'))).toMatchObject({ revision: null, dirty: null, override: true });
});

test('a producer the project does not use needs no copy and is recorded as unused', async () => {
  const { paths, receipt } = await openProducers({}, studio, ['workflow-runner']);
  expect(Object.keys(paths)).toEqual(['workflow-runner']);
  const { repository, revision } = pins['asset-tooling'];
  expect(receipt['asset-tooling']).toEqual({ repository, pinned: revision, used: false });
  // Only a project that asks for Worldgen needs it built.
  expect((await openProducers({}, studio)).receipt.worldgen).toMatchObject({ used: false });
  await expect(openProducers({}, studio, ['worldgen'])).rejects.toThrow('worldgen is not built');
  await expect(fetchProducers(studio, ['wordgen'])).rejects.toThrow('No producer is called wordgen');
});

test('a failed build, local edits and a branch name instead of a revision are refused', async () => {
  const good = pins['workflow-editor'].revision;
  await pin('workflow-editor', await commit('workflow-editor', 'broken', 'exit 3'));
  await expect(fetchProducers(studio, names)).rejects.toThrow(/run build failed/);
  await expect(openProducers({}, studio)).rejects.toThrow('workflow-editor is not built');
  await writeFile(join(pinnedCheckout('workflow-editor', studio), 'version'), 'edited');
  await expect(fetchProducers(studio, names)).rejects.toThrow('has local edits');
  expect(await readFile(join(pinnedCheckout('workflow-editor', studio), 'version'), 'utf8')).toBe('edited');
  git(pinnedCheckout('workflow-editor', studio), 'checkout', '--quiet', '.');
  await pin('workflow-editor', good);
  await fetchProducers(studio, names);
  expect(await built('workflow-editor')).toBe('one');
  await pin('workflow-editor', 'main');
  await expect(openProducers({}, studio)).rejects.toThrow('full 40-character revision');
});
