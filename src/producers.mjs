// The pinned producers: Workflow Editor, Workflow Runner and Asset Tooling at the revisions in producers.json, fetched and
// built under .producers/ by `bun run producers`. A project opens them here, unless a flag names another checkout, and
// writes what it opened into its run receipt.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
/** Every producer with the package scripts that build it after its install. */
const builds = { 'workflow-editor': ['build', 'example:build'], 'workflow-runner': ['build'], 'asset-tooling': [] };

function git(cwd, args) {
  if (!existsSync(cwd)) return null;
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'ignore' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

/** What identifies a checkout's build: its commit and whether tracked files differ from it. */
export function checkoutRevision(path) {
  const revision = git(path, ['rev-parse', 'HEAD']);
  return { revision, dirty: revision ? git(path, ['status', '--porcelain', '--untracked-files=no']) !== '' : null };
}

/** Where `bun run producers` puts a producer. */
export const pinnedCheckout = (name, studio = root) => join(studio, '.producers', name);
// Written after the last build step, so an interrupted fetch or a failed build never counts as ready.
const readyMarker = (name, studio) => pinnedCheckout(name, studio) + '.ready';

async function readPins(studio) {
  const pins = JSON.parse(await readFile(join(studio, 'producers.json'), 'utf8'));
  for (const name of Object.keys(builds)) {
    if (typeof pins[name]?.repository !== 'string' || !/^[0-9a-f]{40}$/.test(pins[name].revision)) {
      throw new Error(`producers.json must give ${name} a repository and a full 40-character revision`);
    }
  }
  return pins;
}

async function isReady(name, studio, revision) {
  const built = await readFile(readyMarker(name, studio), 'utf8').catch(() => '');
  return built === revision && git(pinnedCheckout(name, studio), ['rev-parse', 'HEAD']) === revision;
}

/**
 * The checkouts a project runs against: `values[name]` where a flag names one, the pinned copy otherwise. `names` lists
 * the producers the project uses. Returns each checkout's path by name, and `receipt`, the entry for the run receipt: the
 * pin, the revision actually opened, whether it had local edits and whether it was an override.
 */
export async function openProducers(values, studio, names = Object.keys(builds)) {
  const pins = await readPins(studio), paths = {}, receipt = {};
  for (const name of Object.keys(builds)) {
    const { repository, revision: pinned } = pins[name];
    if (!names.includes(name)) {
      receipt[name] = { repository, pinned, used: false };
      continue;
    }
    const path = resolve(values[name] ?? pinnedCheckout(name, studio));
    const override = path !== pinnedCheckout(name, studio);
    if (!override && !await isReady(name, studio, pinned)) {
      throw new Error(`The pinned ${name} is not built at ${pinned}. Run bun run producers, or pass --${name} with a checkout of your own.`);
    }
    // A directory inside some other repository has no revision of its own.
    const own = git(path, ['rev-parse', '--show-prefix']) === '';
    paths[name] = path;
    receipt[name] = { repository, pinned, ...(own ? checkoutRevision(path) : { revision: null, dirty: null }), override, used: true };
  }
  return { paths, receipt };
}

async function run(cwd, command) {
  // Large files stay LFS pointers; the READMEs of the projects that need them say how to pull them.
  const child = Bun.spawn(command, { cwd, env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' }, stdout: 'inherit', stderr: 'inherit' });
  if (await child.exited !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}`);
}

/** Fetch and build every producer at its pin. A copy that is already built there is left alone. */
export async function fetchProducers(studio = root) {
  const pins = await readPins(studio);
  for (const [name, scripts] of Object.entries(builds)) {
    const { repository, revision } = pins[name], path = pinnedCheckout(name, studio);
    if (await isReady(name, studio, revision)) {
      console.error(`${name} is ready at ${revision}`);
      continue;
    }
    console.error(`Fetch and build ${name} at ${revision}`);
    await mkdir(path, { recursive: true });
    if (!existsSync(join(path, '.git'))) await run(path, ['git', 'init', '--quiet']);
    else if (checkoutRevision(path).dirty) {
      throw new Error(`${path} has local edits. Move them to a checkout of your own and pass it with --${name}.`);
    }
    await rm(readyMarker(name, studio), { force: true });
    await run(path, ['git', 'config', 'remote.origin.url', repository]);
    await run(path, ['git', 'fetch', '--quiet', '--depth', '1', 'origin', revision]);
    await run(path, ['git', 'checkout', '--quiet', '--detach', revision]);
    await run(path, [process.execPath, 'install', '--frozen-lockfile']);
    for (const script of scripts) await run(path, [process.execPath, 'run', script]);
    await writeFile(readyMarker(name, studio), revision);
  }
}

if (import.meta.main) {
  fetchProducers().catch(error => { console.error(error.message); process.exitCode = 1; });
}
