// The pinned producers: Workflow Editor, Workflow Runner, Asset Tooling, Render Engine and Worldgen at the revisions in producers.json,
// fetched and built under .producers/ by `bun run producers [NAME ...]`. A project opens them here, unless a flag names
// another checkout, and writes what it opened into its run receipt.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { WorkflowRunResult } from '@moritzbrantner/workflow-runner';
import { messageOf, type StudioValues } from './project.ts';

const root = resolve(import.meta.dir, '..');
const bun = (...args: string[]) => [process.execPath, ...args];
const install = bun('install', '--frozen-lockfile');
/** Every producer with the commands that build it. Worldgen is last: without Cargo, the others are built all the same. */
const builds = {
  'workflow-editor': [install, bun('run', 'build'), bun('run', 'example:build')],
  'workflow-runner': [install, bun('run', 'build')],
  'asset-tooling': [install],
  'render-engine': [],
  worldgen: [['cargo', 'build', '--release', '--locked', '-p', 'worldgen-studio']],
} satisfies Record<string, string[][]>;
export type ProducerName = keyof typeof builds;
const isProducer = (name: string): name is ProducerName => Object.hasOwn(builds, name);
const producerNames = Object.keys(builds).filter(isProducer);

type Pin = { repository: string; revision: string };
type Pins = Record<ProducerName, Pin>;
/** What a run receipt says about one producer. */
export type ProducerReceipt =
  | { repository: string; pinned: string; used: false }
  | { repository: string; pinned: string; used: true; override: boolean; revision: string | null; dirty: boolean | null };

/** The built modules of Workflow Editor and Workflow Runner that adapters load, by their name in `dist`. */
type WorkflowModules = {
  persistence: typeof import('@moritzbrantner/workflow-editor/persistence');
  compiler: typeof import('@moritzbrantner/workflow-editor/compiler');
  core: typeof import('@moritzbrantner/workflow-editor/core');
  layout: typeof import('@moritzbrantner/workflow-editor/layout');
  index: typeof import('@moritzbrantner/workflow-runner');
};
/** Load a module from the checkout a project opened, so that a flag's checkout wins over the pinned one. */
export const loadWorkflowModule = <Name extends keyof WorkflowModules>(checkout: string, name: Name): Promise<WorkflowModules[Name]> =>
  import(pathToFileURL(join(checkout, 'dist', name + '.js')).href);

/** Why a graph did not finish, in the runner's words where it has any. */
export const runFailure = (result: WorkflowRunResult, otherwise: string) =>
  new Error('error' in result && result.error ? result.error.message : otherwise);

function git(cwd: string, args: string[]) {
  if (!existsSync(cwd)) return null;
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'ignore' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : null;
}

/** What identifies a checkout's build: its commit and whether tracked files differ from it. */
export function checkoutRevision(path: string) {
  const revision = git(path, ['rev-parse', 'HEAD']);
  return { revision, dirty: revision ? git(path, ['status', '--porcelain', '--untracked-files=no']) !== '' : null };
}

/** Where `bun run producers` puts a producer. */
export const pinnedCheckout = (name: string, studio = root) => join(studio, '.producers', name);
// Written after the last build step, so an interrupted fetch or a failed build never counts as ready.
const readyMarker = (name: string, studio: string) => pinnedCheckout(name, studio) + '.ready';

async function readPins(studio: string): Promise<Pins> {
  const pins = JSON.parse(await readFile(join(studio, 'producers.json'), 'utf8'));
  for (const name of producerNames) {
    if (typeof pins[name]?.repository !== 'string' || !/^[0-9a-f]{40}$/.test(pins[name].revision)) {
      throw new Error(`producers.json must give ${name} a repository and a full 40-character revision`);
    }
  }
  return pins;
}

async function isReady(name: string, studio: string, revision: string) {
  const built = await readFile(readyMarker(name, studio), 'utf8').catch(() => '');
  return built === revision && git(pinnedCheckout(name, studio), ['rev-parse', 'HEAD']) === revision;
}

/**
 * The checkouts a project runs against: `values[name]` where a flag names one, the pinned copy otherwise. `names` lists
 * the producers the project uses. Returns each checkout's path by name, and `receipt`, the entry for the run receipt: the
 * pin, the revision actually opened, whether it had local edits and whether it was an override.
 */
export async function openProducers<Name extends ProducerName = 'workflow-editor' | 'workflow-runner' | 'asset-tooling'>(
  values: StudioValues, studio: string, names: readonly Name[] = ['workflow-editor', 'workflow-runner', 'asset-tooling'] as Name[],
): Promise<{ paths: Record<Name, string>; receipt: Record<ProducerName, ProducerReceipt> }> {
  const pins = await readPins(studio), paths: Partial<Record<ProducerName, string>> = {}, receipt: Partial<Record<ProducerName, ProducerReceipt>> = {};
  for (const name of producerNames) {
    const { repository, revision: pinned } = pins[name];
    if (!(names as readonly ProducerName[]).includes(name)) {
      receipt[name] = { repository, pinned, used: false };
      continue;
    }
    const named = values[name];
    const path = resolve(typeof named === 'string' ? named : pinnedCheckout(name, studio));
    const override = path !== pinnedCheckout(name, studio);
    if (!override && !await isReady(name, studio, pinned)) {
      throw new Error(`The pinned ${name} is not built at ${pinned}. Run bun run producers, or pass --${name} with a checkout of your own.`);
    }
    // A directory inside some other repository has no revision of its own.
    const own = git(path, ['rev-parse', '--show-prefix']) === '';
    paths[name] = path;
    receipt[name] = { repository, pinned, ...(own ? checkoutRevision(path) : { revision: null, dirty: null }), override, used: true };
  }
  // The loop gave every producer a receipt and every named one a path.
  return { paths: paths as Record<Name, string>, receipt: receipt as Record<ProducerName, ProducerReceipt> };
}

async function run(cwd: string, command: string[]) {
  // Large files stay LFS pointers; the READMEs of the projects that need them say how to pull them.
  const child = Bun.spawn(command, { cwd, env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' }, stdout: 'inherit', stderr: 'inherit' });
  if (await child.exited !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}`);
}

/** Fetch and build the named producers at their pins. A copy that is already built there is left alone. */
export async function fetchProducers(studio = root, names: readonly string[] = producerNames) {
  const pins = await readPins(studio);
  const known = names.map(name => {
    if (!isProducer(name)) throw new Error(`No producer is called ${name}. Choose from ${producerNames.join(', ')}`);
    return name;
  });
  for (const name of known) {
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
    for (const command of builds[name]) await run(path, command);
    await writeFile(readyMarker(name, studio), revision);
  }
}

if (import.meta.main) {
  const names = process.argv.slice(2);
  fetchProducers(root, names.length ? names : undefined).catch(error => { console.error(messageOf(error)); process.exitCode = 1; });
}
