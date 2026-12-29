import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { graphFromList, starterKind, type GeometryCatalog } from './catalog.ts';
import type { BlendExchange, WorkflowDocument, WorkflowFile } from '../../src/project.ts';
import type { PartList } from './family-document.ts';
import type { GeometryWorkflow } from './project.ts';

const bridge = join(import.meta.dir, 'blend.py');
const stock = join(import.meta.dir, '../../scripts/stock-blend.py');
const limit = 48 * 1024 * 1024;

async function blender(script: string, ...args: string[]) {
  const executable = process.env.ASSET_TOOLING_BLENDER;
  if (!executable) throw new Error('Set ASSET_TOOLING_BLENDER to the pinned Blender');
  const processHandle = Bun.spawn([executable, '-b', '-t', '6', '--factory-startup', '--disable-autoexec',
    '--python-exit-code', '1', '-P', script, '--', ...args], { stdout: 'pipe', stderr: 'pipe', timeout: 120000 });
  const [code, output, errors] = await Promise.all([processHandle.exited, new Response(processHandle.stdout).text(), new Response(processHandle.stderr).text()]);
  if (code !== 0) throw new Error('Blender exchange failed\n' + (output + errors).slice(-1000));
}

function meshGraph(catalog: GeometryCatalog, geometry: string) {
  const file = graphFromList({ id: geometry, name: 'Evaluated Blender mesh', exportedAt: new Date().toISOString(), nodes: [{ id: 'display', group: 'Place Part', x: 470, y: 40 }], connections: [] }, catalog);
  const starter = catalog.templates.find(t => t.kind === starterKind);
  if (!starter) throw new Error('The catalog has no starter geometry');
  const { inputs, outputs } = starter;
  file.document.nodes.unshift({ id: 'source', label: 'Imported mesh', kind: starterKind, inputs, outputs, x: 40, y: 40, data: { geometry } });
  file.document.edges.push({ id: 'mesh-part', sourceNodeId: 'source', sourcePortId: 'geometry', targetNodeId: 'display', targetPortId: 'part' });
  return file;
}

type ExchangeOptions = {
  out: string;
  assets: string;
  catalog: GeometryCatalog;
  bake: (compiled: GeometryWorkflow, id: string) => Promise<string>;
  compile: (text: string) => GeometryWorkflow;
};
/** A mesh output of a finished run, as its `manifest.json` lists it. */
type Product = { key: string; variant: string; path: string };

export function createBlendExchange({ out, assets, catalog, bake, compile }: ExchangeOptions): BlendExchange<GeometryWorkflow> {
  async function temporary<Result>(work: (directory: string) => Promise<Result>): Promise<Result> {
    await mkdir(out, { recursive: true });
    const dir = await mkdtemp(join(out, '.blend-'));
    try { return await work(dir); } finally { await rm(dir, { recursive: true, force: true }); }
  }

  async function read(bytes: Uint8Array): Promise<{ files: WorkflowFile[]; mode: string }> {
    if (!bytes.length || bytes.length > limit) throw new Error('Choose a nonempty Blender file up to 48 MiB');
    return temporary(async dir => {
      await writeFile(join(dir, 'input.blend'), bytes);
      await blender(bridge, 'read', dir);
      const lists: Omit<PartList, 'exportedAt'>[] = await Bun.file(join(dir, 'graphs.json')).json();
      const exportedAt = new Date().toISOString();
      const files = lists.map(list => graphFromList({ ...list, exportedAt }, catalog));
      if (!files.length) {
        const mesh = await readFile(join(dir, 'mesh.glb'));
        const id = 'blend-' + createHash('sha256').update(mesh).digest('hex');
        await mkdir(join(out, 'imports'), { recursive: true });
        await writeFile(join(out, 'imports', id + '.glb'), mesh);
        files.push(meshGraph(catalog, id));
      }
      const ids = new Set<string>();
      for (const file of files) {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(file.documentId) || ids.has(file.documentId)) throw new Error('Invalid or duplicate Blender assembly ID');
        ids.add(file.documentId);
        compile(JSON.stringify(file));
      }
      return { mode: lists.length ? 'procedural' : 'mesh', files };
    });
  }

  const supported = new Set(catalog.groups.filter(g => ['stock','radial','techniques'].includes(g.family)).map(g => g.kind));
  async function write(compiled: GeometryWorkflow): Promise<{ bytes: Uint8Array<ArrayBuffer>; mode: string }> {
    const { nodes, edges }: WorkflowDocument = compiled.expanded ?? compiled.file.document;
    const native = nodes.some(n => n.id === 'display') && nodes.every(n => n.kind !== undefined && supported.has(n.kind));
    const run = await bake(compiled, crypto.randomUUID());
    return temporary(async dir => {
      const result = join(dir, 'result.blend');
      if (native) {
        const { finishStock }: { finishStock(run: string, out: string): Promise<unknown> } = await import(join(assets, 'scripts/finish-stock.ts'));
        await finishStock(run, join(dir, 'models/model'));
        await writeFile(join(dir, 'model.workflow.json'), JSON.stringify({ ...compiled.file, document: { nodes, edges } }));
        await blender(stock, assets, join(dir, 'models'), result, dir);
      } else {
        const manifest = Bun.file(join(run, 'manifest.json'));
        const products: Product[] = await manifest.exists() ? (await manifest.json()).assets : [];
        const outputs = products.filter(p => !edges.some(e => e.sourceNodeId === p.key && e.sourcePortId === p.variant))
          .map(p => ({ name: p.key + ' ' + p.variant, path: join(run, p.path) }));
        if (!outputs.length) throw new Error('No terminal triangle mesh to export');
        await writeFile(join(dir, 'outputs.json'), JSON.stringify(outputs));
        await blender(bridge, 'pack', dir);
      }
      return { mode: native ? 'procedural' : 'mesh', bytes: await readFile(result) };
    });
  }
  return { read, write, limit };
}
