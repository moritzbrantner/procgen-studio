import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RunFile } from '../../src/project.ts';
import { isObject, type Prop, type PropSettings } from './catalog.ts';

type Fingerprint = { sha256: string; byteLength: number };
type Source = { script: string; sha256: string };
type Vec3 = [x: number, y: number, z: number];
type Bounds = { min: Vec3; max: Vec3 };
type Entry = Pick<Prop, 'id' | 'key' | 'family' | 'triangleBudget'>;
type Arguments = { schemaVersion: number; prop: string; cropSeed?: number | boolean; furniture?: PropSettings };
/** The producer's answer to one build. `snapshot` and `verifyEvidence` check it against the files before any of it is used. */
type Built = {
  blenderVersion: string; producerRevision: string | null;
  model: Fingerprint & { path: string; triangles: number; materials: string[] };
  generation: { executed: number; reused: number; cacheKey: string };
  tar: string; tarSha256: string; tarByteLength: number; recipe: string; descriptor: string; receipt: string; lineage: string;
  artifacts: { recipe: Fingerprint; descriptor: Fingerprint; receipt: Fingerprint; lineage: Fingerprint };
};
type Recipe = {
  schema: string; prop: string; cropSeed?: number; furniture?: PropSettings;
  source: Source & { blenderVersion: string; outpost: Source; common: Source };
};
type Descriptor = { key: string; role: string; family: string; triangles: number; bounds: Bounds; footprint: Record<string, number> };
type Provenance = {
  schemaVersion: number; assetId: string; parameters: { arguments: Arguments; blenderVersion: string }; output: { sha256: string };
  inputs: Record<string, { sha256: string; path: string }>;
};
type Lineage = { recipe: Recipe; prop: Fingerprint & { metadata: { sourceSha256: string } } };
type Evidence = { recipe: Recipe; descriptor: Descriptor; provenance: Provenance; lineage: Lineage; model: Buffer };
export type ArtifactName = 'archive' | 'model' | 'recipe' | 'descriptor' | 'provenance' | 'lineage';
export type Snapshot = {
  files: Record<ArtifactName, RunFile>; generation: Built['generation']; model: { triangles: number; materials: string[]; bounds: Bounds };
  producerRevision: string | null; blenderVersion: string;
};

export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sha256 = /^[a-f0-9]{64}$/;
const fingerprint = (bytes: Uint8Array): Fingerprint => ({ sha256: digest(bytes), byteLength: bytes.length });
const script = (assets: string) => join(assets, 'scripts', 'build-settlement-props.ts');
const json = (bytes: Buffer) => JSON.parse(bytes.toString('utf8'));
export const artifactNames = (key: string): Record<ArtifactName, string> => ({ archive: key + '.tar', model: key + '.glb', recipe: 'recipe.json',
  descriptor: 'descriptor.json', provenance: 'provenance.json', lineage: 'lineage.json' });

async function runJson<Result>(args: [command: string, ...rest: string[]], cwd: string, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  const [command, ...argv] = args;
  const child = spawn(command, argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: Boolean(signal) });
  const stop = () => {
    if (child.pid === undefined) return;
    // The worker, its flock and the producer (including Blender) share this process group.
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) child.kill('SIGKILL'); }
  };
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) stop();
    const [code, exitedBy] = await once(child, 'close');
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(stderr.trim() || `Producer process exited ${exitedBy ?? code}`);
    return JSON.parse(stdout);
  } finally { signal?.removeEventListener('abort', stop); }
}

export function readProducerCatalog(assets: string): Promise<unknown> {
  return runJson(['bun', script(assets), 'catalog'], assets);
}

function checkFingerprint(bytes: Uint8Array, expected: Fingerprint, label: string) {
  if (!isObject(expected) || bytes.length !== expected.byteLength || digest(bytes) !== expected.sha256) {
    throw new Error(`Settlement ${label} differs from its declared output`);
  }
}

async function localFile(root: string, path: string) {
  const target = await realpath(path);
  const child = relative(root, target);
  if (!child || child.startsWith('..' + sep) || child === '..' || isAbsolute(child)) {
    throw new Error('Settlement producer returned a file outside its workspace');
  }
  return readFile(target);
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

async function verifyEvidence(assets: string, entry: Entry, args: Arguments, built: Built, { recipe, descriptor, provenance, lineage, model }: Evidence) {
  const { cropSeed, furniture } = args;
  if (recipe?.schema !== 'settlement-prop-recipe-v1' || recipe.prop !== entry.id || recipe.cropSeed !== cropSeed ||
      !isDeepStrictEqual(recipe.furniture, furniture) ||
      recipe.source?.blenderVersion !== built.blenderVersion || !isDeepStrictEqual(lineage?.recipe, recipe)) {
    throw new Error('Invalid settlement recipe or lineage');
  }
  const bounds = descriptor?.bounds;
  if (descriptor?.key !== entry.key || descriptor.role !== entry.id || descriptor.family !== entry.family ||
      descriptor.triangles !== built.model.triangles || !Number.isSafeInteger(descriptor.triangles) ||
      descriptor.triangles < 1 || descriptor.triangles > entry.triangleBudget ||
      !isVec3(bounds?.min) || !isVec3(bounds?.max) || ([0, 1, 2] as const).some(i => bounds.min[i] > bounds.max[i]) ||
      ['width', 'height', 'depth'].some(key => !((descriptor.footprint?.[key] ?? NaN) >= 0) || descriptor.footprint[key] === Infinity)) {
    throw new Error('Invalid settlement descriptor');
  }
  if (provenance?.schemaVersion !== 2 || provenance.assetId !== entry.key ||
      !isDeepStrictEqual(provenance.parameters?.arguments, args) || provenance.parameters.blenderVersion !== built.blenderVersion ||
      provenance.output?.sha256 !== lineage.prop?.metadata?.sourceSha256 || !sha256.test(provenance.output?.sha256 ?? '') ||
      lineage.prop?.sha256 !== built.model.sha256 || lineage.prop.byteLength !== model.length) {
    throw new Error('Invalid settlement generation receipt');
  }
  const sources = { script: recipe.source, outpost: recipe.source.outpost, common: recipe.source.common };
  const root = await realpath(assets);
  await Promise.all(Object.entries(sources).map(async ([name, source]) => {
    const pinned = provenance.inputs?.[name];
    if (typeof source?.script !== 'string' || isAbsolute(source.script) || !sha256.test(source.sha256 ?? '') ||
        pinned?.sha256 !== source.sha256 || pinned.path !== basename(source.script)) {
      throw new Error('Invalid settlement source digest for ' + name);
    }
    if (digest(await localFile(root, join(root, source.script))) !== source.sha256) {
      throw new Error('Settlement source changed: ' + source.script);
    }
  }));
  if (model.length < 20 || model.toString('ascii', 0, 4) !== 'glTF' || model.readUInt32LE(4) !== 2 || model.readUInt32LE(8) !== model.length) {
    throw new Error('Invalid settlement GLB');
  }
}

/** Do the same for each of a prop's six files, at once. */
async function eachArtifact<Result>(work: (name: ArtifactName) => Promise<Result>): Promise<Record<ArtifactName, Result>> {
  const [archive, model, recipe, descriptor, provenance, lineage] = await Promise.all(
    [work('archive'), work('model'), work('recipe'), work('descriptor'), work('provenance'), work('lineage')]);
  return { archive, model, recipe, descriptor, provenance, lineage };
}

async function snapshot(assets: string, cache: string, target: string, entry: Entry, settings: PropSettings): Promise<Snapshot> {
  const { cropSeed, ...parameters } = settings;
  const furniture = Object.keys(parameters).length ? parameters : undefined;
  const args: Arguments = { schemaVersion: 1, prop: entry.id,
    ...(cropSeed === undefined ? {} : { cropSeed }), ...(furniture === undefined ? {} : { furniture }) };
  const built = await runJson<Built>(['bun', script(assets), '--prop', entry.id,
    ...(cropSeed === undefined ? [] : ['--crop-seed', String(cropSeed)]),
    ...(furniture === undefined ? [] : ['--settings', JSON.stringify(furniture)]),
    '--out', cache], assets);
  if (typeof built?.blenderVersion !== 'string' || (built.producerRevision !== null && typeof built.producerRevision !== 'string') ||
      !isObject(built.model) || !Array.isArray(built.model.materials) || !isObject(built.artifacts) ||
      ![0, 1].includes(built.generation?.executed) || ![0, 1].includes(built.generation?.reused) ||
      built.generation.executed + built.generation.reused !== 1 || !sha256.test(built.generation.cacheKey ?? '')) {
    throw new Error('Invalid settlement producer output schema');
  }
  const root = await realpath(cache);
  const names = artifactNames(entry.key);
  const artifacts: Record<ArtifactName, [path: string, expected: Fingerprint]> = {
    archive: [built.tar, { sha256: built.tarSha256, byteLength: built.tarByteLength }],
    model: [built.model.path, built.model],
    recipe: [built.recipe, built.artifacts.recipe],
    descriptor: [built.descriptor, built.artifacts.descriptor],
    provenance: [built.receipt, built.artifacts.receipt],
    lineage: [built.lineage, built.artifacts.lineage],
  };
  const read = async (name: ArtifactName) => {
    const [path, expected] = artifacts[name];
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Missing settlement ' + name + ' output');
    const data = await localFile(root, path);
    checkFingerprint(data, expected, name);
    return data;
  };
  const bytes = await eachArtifact(read);
  const recipe: Recipe = json(bytes.recipe), descriptor: Descriptor = json(bytes.descriptor);
  await verifyEvidence(assets, entry, args, built, { recipe, descriptor, model: bytes.model,
    provenance: json(bytes.provenance), lineage: json(bytes.lineage) });
  const files = await eachArtifact(async (name): Promise<RunFile> => {
    await Bun.write(join(target, names[name]), bytes[name]);
    return { path: names[name], ...fingerprint(bytes[name]) };
  });
  return { files, generation: built.generation, model: { triangles: descriptor.triangles, materials: built.model.materials,
    bounds: descriptor.bounds }, producerRevision: built.producerRevision, blenderVersion: built.blenderVersion };
}

export function generateProp(assets: string, cache: string, target: string, entry: Entry, settings: PropSettings, signal?: AbortSignal): Promise<Snapshot> {
  const request = JSON.stringify({ target, entry: { id: entry.id, key: entry.key, family: entry.family,
    triangleBudget: entry.triangleBudget }, settings });
  // The producer replaces its selected bundle and metadata within this workspace. Keep the
  // lock through verification and copying so another run cannot change the files underneath us.
  return runJson(['flock', join(cache, '.build.lock'), 'bun', import.meta.path, assets, cache, request], assets, signal);
}

if (import.meta.main) {
  const [assets, cache, request] = process.argv.slice(2);
  if (!assets || !cache || !request) throw new Error('Expected the producer, its workspace and a request');
  const { target, entry, settings } = JSON.parse(request);
  console.log(JSON.stringify(await snapshot(assets, cache, target, entry, settings)));
}
