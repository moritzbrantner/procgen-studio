// Publishes a verified geometry run as one of Asset Tooling's rolling releases. A kit's saved graph is a file in Asset
// Tooling, and Asset Tooling builds and uploads the kit from it (publish-releases.yml there). So Studio uploads nothing:
//   a dry run    builds the archive with the run's graph, exactly as the release build does, and compares it with the live one
//   a publish    checks that the run is the graph on Asset Tooling's main branch, then starts its workflow for the release
// releases.json names each release's graph file and the nodes its kit takes, so another kit is one entry there.
import { constants, copyFile, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const definitions = JSON.parse(await readFile(join(import.meta.dir, 'releases.json'), 'utf8'));
const workflow = 'publish-releases.yml';
/** Folders of the producer that no build reads, left out of its copy. */
const unread = ['review', 'test', 'docs'];

async function load(assets, path, names) {
  const module = existsSync(join(assets, path)) ? await import(pathToFileURL(join(assets, path)).href) : {};
  const missing = names.find(name => typeof module[name] !== 'function');
  if (missing) throw new Error(`Asset Tooling at ${assets} has no ${missing} in ${path}. Publishing needs moritzbrantner/asset-tooling#1406.`);
  return module;
}

/** Runs a command and returns its output. `live` sends the output to stderr as it comes instead. */
async function command(args, { live = false, signal, ...options } = {}) {
  signal?.throwIfAborted();
  const child = Bun.spawn(args, { env: process.env, ...options, signal, stdin: 'ignore', stdout: live ? 2 : 'pipe', stderr: live ? 2 : 'pipe' });
  const [status, output, messages] = await Promise.all([child.exited, ...[child.stdout, child.stderr].map(stream => live ? '' : new Response(stream).text())]);
  signal?.throwIfAborted();
  if (status !== 0) throw new Error(`${args.slice(0, 4).join(' ')} failed${live ? ', see its messages above' : ': ' + (messages || output).trim()}`);
  return output;
}

/** The nodes that differ between two sets of steps, by ID. The order of steps does not matter. */
export function changedSteps(before, after) {
  const [old, now] = [before, after].map(steps => new Map(steps.map(step => [step.id, step])));
  return [...new Set([...old.keys(), ...now.keys()])].filter(id => !isDeepStrictEqual(old.get(id), now.get(id))).sort();
}

/** What a new archive changes, from the SHA-256 of each file in both. */
export function changedFiles(before, after) {
  return {
    changed: [...after.keys()].filter(path => before.has(path) && before.get(path) !== after.get(path)).sort(),
    added: [...after.keys()].filter(path => !before.has(path)).sort(),
    removed: [...before.keys()].filter(path => !after.has(path)).sort(),
  };
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function archiveFiles(archive, directory) {
  await mkdir(directory, { recursive: true });
  await command(['tar', '-xf', archive, '-C', directory]);
  const files = (await readdir(directory, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name));
  return new Map(await Promise.all(files.map(async path => [relative(directory, path), sha256(await readFile(path))])));
}

/**
 * A copy of the producer with the run's graph in place of the kit's. The producer's own checkout is never changed. Its
 * assets are copied too, at most about 550 MB, because its catalog refuses symbolic links.
 */
async function producerWithGraph(assets, copy, path, text) {
  const files = (await command(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: assets })).split('\0').filter(Boolean);
  for (const file of new Set(files)) {
    if (unread.includes(file.split('/')[0]) || !existsSync(join(assets, file))) continue;
    await mkdir(dirname(join(copy, file)), { recursive: true });
    await copyFile(join(assets, file), join(copy, file), constants.COPYFILE_FICLONE);
  }
  await symlink(join(assets, 'node_modules'), join(copy, 'node_modules'));
  await writeFile(join(copy, path), text);
}

/**
 * Publishes the graph `text` of a verified run as `release`, or with `dryRun` builds its archive and says what it would
 * change. `assets` is the producer checkout, `repository` its GitHub URL and `out` where archives go. Returns the
 * archive's path, or the address of the started workflow.
 */
export async function publishRun({ assets, repository, release, id, text, out, dryRun, notify, signal }) {
  const definition = Object.hasOwn(definitions, release) ? definitions[release] : undefined;
  if (!definition) throw new Error(`No release ${release} is built from a graph. Choose from ${Object.keys(definitions).join(', ')}`);
  const repo = new URL(repository).pathname.slice(1);
  const { parseGeometryGraph, geometryGraphSteps } = await load(assets, 'src/geometry-graph.ts', ['parseGeometryGraph', 'geometryGraphSteps']);
  const { loadConsumers, findConsumers, readArtifacts } = await load(assets, 'scripts/prepare-release.ts', ['loadConsumers', 'findConsumers', 'readArtifacts']);

  // The producer's own reading of the graph, which refuses a missing piece or step by name.
  const graph = parseGeometryGraph(text);
  let steps;
  try { steps = geometryGraphSteps(graph, definition.pieces); } catch (error) {
    throw new Error(`Run ${id} cannot become ${release}: ${error.message}`);
  }
  const taken = new Set(steps.map(step => step.id));
  const preview = graph.nodes.map(node => node.id).filter(node => !taken.has(node));
  if (preview.length) notify(`Not part of ${release}, the kit does these steps itself: ${preview.join(', ')}`);

  notify(`Release: ${release} of ${repo}`);
  const { pinned, renovate, unpinned } = findConsumers(await loadConsumers(), release);
  const consumers = [...pinned.map(({ repo }) => `${repo} (pinned)`), ...renovate.map(({ repo }) => `${repo} (moved by Renovate)`), ...unpinned.map(({ repo }) => `${repo} (loads the live release)`)];
  notify(`Consumers: ${consumers.join(', ') || 'none'}`);

  const merged = parseGeometryGraph(await command(['gh', 'api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${definition.graph}?ref=main`], { signal }));
  const changes = changedSteps(geometryGraphSteps(merged, definition.pieces), steps);
  const route = `${definition.graph} on ${repo}'s main branch differs from this run in ${changes.join(', ')}. ` +
    'Save the run\'s graph over that file and open a pull request there: its merge publishes the release';
  if (!dryRun) {
    if (changes.length) throw new Error(route);
    await command(['gh', 'workflow', 'run', workflow, '--repo', repo, '--ref', 'main', '-f', `release=${release}`], { signal });
    return `https://github.com/${repo}/actions/workflows/${workflow}`;
  }
  notify(changes.length ? route : `The run is ${definition.graph} on ${repo}'s main branch`);

  const stage = join(out, `.publishing-${id}`), target = join(out, 'releases', id, release);
  await rm(stage, { recursive: true, force: true });
  try {
    const producer = join(stage, 'producer'), build = join(stage, 'build'), script = join(producer, 'scripts/publish-release.ts');
    await producerWithGraph(assets, producer, definition.graph, text);
    // The release build's Blender settings. Steps cached by other runs of this machine's Blender could have other bytes.
    const { writeLauncher } = await load(assets, 'scripts/repeatable-blender.ts', ['writeLauncher']);
    const blender = Bun.which(process.env.ASSET_TOOLING_BLENDER ?? 'blender');
    if (!blender) throw new Error('Set ASSET_TOOLING_BLENDER to the pinned Blender');
    const env = { ...process.env, ASSET_TOOLING_BLENDER: await writeLauncher(blender, join(stage, 'blender')),
      ASSET_TOOLING_GENERATION_CACHE_DIR: join(out, '.release-cache') };
    notify(`Build ${release} from the run's graph in Asset Tooling`);
    await command([process.execPath, script, 'build', release, build], { cwd: producer, env, live: true, signal });
    // The build keeps its working files in folders. The release is the files beside them.
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    const files = (await readdir(build, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name).sort();
    for (const file of files) await copyFile(join(build, file), join(target, file));
    const { tar } = await readArtifacts(target);

    await command(['gh', 'release', 'download', release, '--repo', repo, '--pattern', tar, '--dir', stage], { signal });
    const [old, now] = await Promise.all([stage, target].map(directory => readFile(join(directory, tar))));
    notify(`Live archive: ${old.length} bytes, SHA-256 ${sha256(old)}`);
    notify(`This archive: ${now.length} bytes, SHA-256 ${sha256(now)}`);
    if (old.equals(now)) notify('No difference: publishing it would change nothing');
    else {
      const difference = changedFiles(await archiveFiles(join(stage, tar), join(stage, 'live')), await archiveFiles(join(target, tar), join(stage, 'new')));
      for (const [what, paths] of Object.entries(difference)) for (const path of paths) notify(`  ${what}: ${path}`);
      notify(`Files ${Object.entries(difference).map(([what, paths]) => `${what}: ${paths.length}`).join(', ')}`);
    }
    // Last, since it fails where the publish would be refused: over budget, or a consumer that pins the old archive.
    notify('Asset Tooling\'s own dry run of the publish:');
    await command([process.execPath, script, 'publish', release, target, '--dry-run'], { cwd: producer, env, live: true, signal });
    return join(target, tar);
  } finally { await rm(stage, { recursive: true, force: true }); }
}
