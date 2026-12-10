import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isObject } from './catalog.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sha256 = /^[a-f0-9]{64}$/;
const fingerprint = bytes => ({ sha256: digest(bytes), byteLength: bytes.length });
const script = assets => join(assets, 'scripts', 'build-settlement-props.ts');
const json = bytes => JSON.parse(bytes.toString('utf8'));
export const artifactNames = key => ({ archive: key + '.tar', model: key + '.glb', recipe: 'recipe.json',
  descriptor: 'descriptor.json', provenance: 'provenance.json', lineage: 'lineage.json' });

async function runJson(args, cwd, signal) {
  signal?.throwIfAborted();
  const [command, ...argv] = args;
  const child = spawn(command, argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: Boolean(signal) });
  const stop = () => {
    if (child.pid === undefined) return;
    // The worker, its flock and the producer (including Blender) share this process group.
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') child.kill('SIGKILL'); }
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

export function readProducerCatalog(assets) {
  return runJson(['bun', script(assets), 'catalog'], assets);
}

function checkFingerprint(bytes, expected, label) {
  if (!isObject(expected) || bytes.length !== expected.byteLength || digest(bytes) !== expected.sha256) {
    throw new Error(`Settlement ${label} differs from its declared output`);
  }
}

async function localFile(root, path) {
  const target = await realpath(path);
  const child = relative(root, target);
  if (!child || child.startsWith('..' + sep) || child === '..' || isAbsolute(child)) {
    throw new Error('Settlement producer returned a file outside its workspace');
  }
  return readFile(target);
}

function isVec3(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

async function verifyEvidence(assets, entry, args, built, { recipe, descriptor, provenance, lineage, model }) {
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
      !isVec3(bounds?.min) || !isVec3(bounds?.max) || bounds.min.some((value, i) => value > bounds.max[i]) ||
      ['width', 'height', 'depth'].some(key => !Number.isFinite(descriptor.footprint?.[key]) || descriptor.footprint[key] < 0)) {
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

async function snapshot(assets, cache, target, entry, settings) {
  const { cropSeed, ...parameters } = settings;
  const furniture = Object.keys(parameters).length ? parameters : undefined;
  const args = { schemaVersion: 1, prop: entry.id,
    ...(cropSeed === undefined ? {} : { cropSeed }), ...(furniture === undefined ? {} : { furniture }) };
  const built = await runJson(['bun', script(assets), '--prop', entry.id,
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
  const artifacts = {
    archive: [built.tar, { sha256: built.tarSha256, byteLength: built.tarByteLength }],
    model: [built.model.path, built.model],
    recipe: [built.recipe, built.artifacts.recipe],
    descriptor: [built.descriptor, built.artifacts.descriptor],
    provenance: [built.receipt, built.artifacts.receipt],
    lineage: [built.lineage, built.artifacts.lineage],
  };
  const bytes = Object.fromEntries(await Promise.all(Object.entries(artifacts).map(async ([name, [path, expected]]) => {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Missing settlement ' + name + ' output');
    const data = await localFile(root, path);
    checkFingerprint(data, expected, name);
    return [name, data];
  })));
  const recipe = json(bytes.recipe), descriptor = json(bytes.descriptor);
  await verifyEvidence(assets, entry, args, built, { recipe, descriptor, model: bytes.model,
    provenance: json(bytes.provenance), lineage: json(bytes.lineage) });
  const files = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([name, filename]) => {
    await Bun.write(join(target, filename), bytes[name]);
    return [name, { path: filename, ...fingerprint(bytes[name]) }];
  })));
  return { files, generation: built.generation, model: { triangles: descriptor.triangles, materials: built.model.materials,
    bounds: descriptor.bounds }, producerRevision: built.producerRevision, blenderVersion: built.blenderVersion };
}

export function generateProp(assets, cache, target, entry, settings, signal) {
  const request = JSON.stringify({ target, entry: { id: entry.id, key: entry.key, family: entry.family,
    triangleBudget: entry.triangleBudget }, settings });
  // The producer replaces its selected bundle and metadata within this workspace. Keep the
  // lock through verification and copying so another run cannot change the files underneath us.
  return runJson(['flock', join(cache, '.build.lock'), 'bun', import.meta.path, assets, cache, request], assets, signal);
}

if (import.meta.main) {
  const [assets, cache, request] = process.argv.slice(2);
  const { target, entry, settings } = JSON.parse(request);
  console.log(JSON.stringify(await snapshot(assets, cache, target, entry, settings)));
}
