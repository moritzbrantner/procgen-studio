// Bake a set of workflow variations as ordinary runs and record them in a batch manifest.
import { mkdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { expandVariations } from './variations.mjs';

export const maxConcurrency = 4;
export const batchIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const message = error => error instanceof Error ? error.message : String(error);

/** Validate a requested concurrency against the Studio limit and the project's declared limit. */
export function batchConcurrency(value, project) {
  if (value === undefined || value === null) return 1;
  const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(count) || count < 1 || count > maxConcurrency) {
    throw new Error(`Concurrency must be a whole number from 1 to ${maxConcurrency}`);
  }
  const limit = Math.min(maxConcurrency, project.maxConcurrentBakes ?? 1);
  if (count > limit) {
    throw new Error(limit === 1 ? 'This project bakes one variation at a time' : `This project bakes at most ${limit} variations at a time`);
  }
  return count;
}

/** Expand and compile every variation before anything bakes, so one invalid value rejects the batch. */
export async function prepareBatch(project, file, axes) {
  const { axes: resolved, variations } = expandVariations(file, axes);
  const prepared = [];
  for (const variation of variations) {
    try {
      prepared.push({ label: variation.label, values: variation.values, compiled: await project.compile(JSON.stringify(variation.file)) });
    } catch (error) {
      throw new Error(`${variation.label}: ${message(error)}`);
    }
  }
  return { axes: resolved, variations: prepared };
}

/** Keep at most 32 flat, printable metrics from a project adapter. */
export function readMetrics(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Metrics must be an object');
  const entries = Object.entries(value);
  if (entries.length > 32) throw new Error('A run reports at most 32 metrics');
  return Object.fromEntries(entries.map(([key, item]) => {
    if (!key || key.length > 80) throw new Error('Metric names must have 1–80 characters');
    if (typeof item === 'number' ? !Number.isFinite(item) : typeof item === 'string' ? item.length > 200 : typeof item !== 'boolean') {
      throw new Error(`Metric ${key} must be a finite number, a short string or a boolean`);
    }
    return [key, item];
  }));
}

const batchPath = (out, id) => join(out, 'batches', id + '.json');

async function writeManifest(out, manifest) {
  await mkdir(join(out, 'batches'), { recursive: true });
  const path = batchPath(out, manifest.id);
  await Bun.write(path + '.tmp', JSON.stringify(manifest, null, 2) + '\n');
  await rename(path + '.tmp', path);
}

/** Read a saved batch. A batch still marked running belongs to a host that stopped. */
export async function readBatch(out, id) {
  if (!batchIdPattern.test(id)) throw new Error('Invalid batch ID');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(batchPath(out, id), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  if (manifest.status === 'running') {
    manifest.status = 'interrupted';
    for (const entry of manifest.variations) {
      if (entry.status === 'pending' || entry.status === 'running') entry.status = 'interrupted';
    }
  }
  return manifest;
}

/**
 * Bake prepared variations, at most `concurrency` at a time. A failed variation
 * is recorded and the others continue. Cancellation stops the running bakes
 * and leaves the remaining variations cancelled.
 */
export async function runBatch(project, prepared, { id, emit = () => {}, signal, concurrency = 1, onChange = () => {} }) {
  const total = prepared.variations.length;
  const manifest = {
    id, status: 'running', createdAt: new Date().toISOString(), axes: prepared.axes,
    variations: prepared.variations.map(({ label, values }) => ({ label, values, status: 'pending' })),
  };
  // Serialise manifest writes; concurrent workers update different entries.
  // Each state reaches onChange only after it is on disk, so a host restarted
  // at any moment never reads an older status than a client has already seen.
  let writing = Promise.resolve();
  const save = () => {
    const snapshot = structuredClone(manifest);
    writing = writing.then(() => writeManifest(project.out, snapshot)).then(() => onChange(snapshot));
    return writing;
  };
  // The initial state has no earlier saved state to contradict, so it is published at once.
  onChange(structuredClone(manifest));
  await save();
  let next = 0;
  async function worker() {
    while (next < total && !signal?.aborted) {
      const index = next++;
      const entry = manifest.variations[index];
      entry.runId = crypto.randomUUID();
      entry.status = 'running';
      await save();
      emit(`Variation ${index + 1} of ${total}: ${entry.label}`);
      try {
        // A cancellation that arrived while the manifest was being saved must not start a bake.
        signal?.throwIfAborted();
        await project.bake(prepared.variations[index].compiled, entry.runId, line => emit(`[${entry.label}] ${line}`), { signal });
        const outcome = await project.completed(entry.runId);
        if (!outcome) throw new Error('The build produced no completed run');
        Object.assign(entry, { status: 'succeeded' },
          typeof outcome.viewer === 'string' ? { viewer: outcome.viewer } : {},
          typeof outcome.receipt === 'string' ? { receipt: outcome.receipt } : {});
        if (project.metrics) {
          try {
            entry.metrics = readMetrics(await project.metrics(entry.runId));
          } catch (error) {
            entry.metricsError = message(error);
          }
        }
      } catch (error) {
        Object.assign(entry, signal?.aborted ? { status: 'cancelled' } : { status: 'failed', error: message(error) });
      }
      await save();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  for (const entry of manifest.variations) if (entry.status === 'pending') entry.status = 'cancelled';
  manifest.status = signal?.aborted ? 'cancelled' : 'completed';
  manifest.finishedAt = new Date().toISOString();
  await save();
  return structuredClone(manifest);
}
