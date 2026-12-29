// The producer owns per-node caching. This boundary skips an entire finished
// assembly only when its effective inputs and every output still match.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isMissingFile, type WorkflowFile } from '../../src/project.ts';
import { graphFromList } from './catalog.ts';
import type { PartList } from './family-document.ts';
import type { GeometryProject, RunManifest } from './project.ts';
import type { Profile, SurfaceOptions } from './workshop.ts';

/** The files of a finished assembly, by name, with their SHA-256. */
type Outputs = Record<string, string>;
/** What the last build of an assembly was made from. */
type State = { geometry: string; surface: string; run: string; outputs: Outputs };
type FinishedFile = { role: string; path: string; triangles: number };
/** Asset Tooling's scripts/finish-stock.ts. */
export type FinishStock = (run: string, out: string, options: SurfaceOptions) => Promise<FinishedFile[]>;
type Report = { id: string; action: 'reused' | 'refinished' | 'built'; run: string; triangles?: number; blenderRuns?: number };
export type BuildOptions = {
  parts: PartList[]; selected: ReadonlySet<string>; output: string; assets: string; spec: Profile; finishStock: FinishStock;
  project: Pick<GeometryProject, 'catalog' | 'compile' | 'geometrySources' | 'completed' | 'out' | 'bake'>;
};

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const fingerprint = (data: unknown) => hash(JSON.stringify(data));
const fileHash = async (path: string) => hash(await readFile(path));
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export function geometryKey(workflow: Pick<WorkflowFile, 'document'>, inputs: unknown): string {
  const { nodes, edges } = workflow.document;
  return fingerprint({ inputs, nodes: nodes.map(({ id, kind, data }) => ({ id, kind, data })), edges });
}

async function intact(directory: string, outputs: Outputs | undefined) {
  if (!outputs || !outputs['parts.json'] || !outputs['family.json'] || !outputs['display.glb']) return false;
  try {
    for (const [file, digest] of Object.entries(outputs)) {
      if (!/^(?:(?:display|collision|hit|hurt)\.glb|(?:parts|family)\.json)$/.test(file) ||
          await fileHash(join(directory, file)) !== digest) return false;
    }
    const manifest: { files: FinishedFile[] } = await Bun.file(join(directory, 'parts.json')).json();
    return manifest.files.every(({ path }) => Object.hasOwn(outputs, path));
  } catch (error) {
    if (isMissingFile(error)) return false;
    throw error;
  }
}

async function save(path: string, text: string) {
  const temp = path + '.' + crypto.randomUUID();
  await writeFile(temp, text);
  await rename(temp, path);
}

export async function buildAssemblies({ parts, selected, project, output, assets, spec, finishStock }: BuildOptions): Promise<Report[]> {
  for (const id of selected) if (!parts.some(part => part.id === id)) throw new Error('Unknown part ' + id);
  const plan = parts.filter(part => !selected.size || selected.has(part.id)).map(part => {
    const file = graphFromList(part, project.catalog);
    const compiled = project.compile(JSON.stringify(file));
    return { file, compiled, id: part.id };
  });
  const graphs = join(output, 'graphs');
  await mkdir(graphs, { recursive: true });
  const state = join(output, '.stock');
  await mkdir(state, { recursive: true });
  const sources = await project.geometrySources();
  const inputs = { sources, blender: project.catalog.blenderVersion, library: project.catalog.library,
    adapter: await fileHash(join(import.meta.dir, 'project.ts')), runtime: Bun.version };
  const finish = await Promise.all(['scripts/finish-stock.ts','src/stock-surface.ts','src/effect-flipbook-raster.ts','bun.lock'].map(p => fileHash(join(assets, p))));
  const report: Report[] = [];
  for (const { id, file, compiled } of plan) {
    const key = id.replace(/-inside$/, '');
    const options: SurfaceOptions = { ...spec.defaults, ...spec.overrides?.[key] };
    if (options.layers) options.layers = { ...spec.defaults?.layers, ...spec.overrides?.[key]?.layers };
    const geometry = geometryKey(file, inputs);
    const surface = fingerprint({ geometry, options, finish });
    const path = join(state, id + '.json');
    const previous: State | null = await Bun.file(path).json().catch((error: unknown) => {
      if (isMissingFile(error) || error instanceof SyntaxError) return null;
      throw error;
    });
    const directory = join(output, 'models', id);
    const workflow = join(graphs, id + '.workflow.json');
    const text = JSON.stringify(file) + '\n';
    if (!await Bun.file(workflow).exists() || await fileHash(workflow) !== hash(text)) await save(workflow, text);
    if (previous?.surface === surface && await intact(directory, previous.outputs)) {
      report.push({ id, action: 'reused', run: previous.run });
      continue;
    }
    let runId = previous?.geometry === geometry ? previous.run : undefined;
    if (runId && !await project.completed(runId)) runId = undefined;
    const action = runId ? 'refinished' : 'built';
    let run: string;
    if (runId) run = join(project.out, 'runs', runId);
    else {
      runId = crypto.randomUUID();
      run = await project.bake(compiled, runId);
    }
    const stage = join(state, crypto.randomUUID());
    try {
      const files = await finishStock(run, stage, options);
      await writeFile(join(stage, 'family.json'), json({ version: 1, key, options }));
      const names = ['family.json', 'parts.json', ...files.map(f => f.path)];
      const outputs: Outputs = Object.fromEntries(await Promise.all(names.map(async name => [name, await fileHash(join(stage,name))])));
      await mkdir(directory, { recursive: true });
      for (const name of names) await rename(join(stage, name), join(directory, name));
      for (const role of ['collision.glb','hit.glb','hurt.glb']) {
        if (previous?.outputs?.[role] && !outputs[role] && await Bun.file(join(directory, role)).exists() &&
            await fileHash(join(directory,role)) === previous.outputs[role]) await rm(join(directory,role));
      }
      await save(path, json({ geometry, surface, run: runId, outputs }));
      const result: RunManifest = await Bun.file(join(run, 'geometry.json')).json();
      report.push({ id, action, run: runId, triangles: files.find(f => f.role === 'display')?.triangles ?? 0,
        blenderRuns: action === 'built' ? result.nodes.filter(n => n.cache === 'miss').length : 0 });
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  await save(join(output, 'stock-report.json'), json(report));
  return report;
}
