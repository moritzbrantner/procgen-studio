import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { graphFromList, groupKind, starterKind } from './catalog.mjs';

const bridge = join(import.meta.dir, 'blend.py');
const stock = join(import.meta.dir, '../../scripts/stock-blend.py');
const supported = new Set(['Cut Stock', 'Turned Stock', 'Bored Stock', 'Fit Parts', 'Place Part', 'Repeat Part', 'Radial Repeat', 'Wheel Bounds', 'Part Bounds'].map(groupKind));
const limit = 48 * 1024 * 1024;

async function blender(script, ...args) {
  const processHandle = Bun.spawn([process.env.ASSET_TOOLING_BLENDER, '-b', '-t', '6', '--factory-startup', '--disable-autoexec',
    '--python-exit-code', '1', '-P', script, '--', ...args], { stdout: 'pipe', stderr: 'pipe', timeout: 120000 });
  const [code, output, errors] = await Promise.all([processHandle.exited, new Response(processHandle.stdout).text(), new Response(processHandle.stderr).text()]);
  if (code !== 0) throw new Error('Blender exchange failed\n' + (output + errors).slice(-1000));
}

function meshGraph(catalog, geometry) {
  const file = graphFromList({ id: geometry, name: 'Evaluated Blender mesh', nodes: [{ id: 'display', group: 'Place Part', x: 470, y: 40 }], connections: [] }, catalog);
  const { inputs, outputs } = catalog.templates.find(t => t.kind === starterKind);
  file.document.nodes.unshift({ id: 'source', label: 'Imported mesh', kind: starterKind, inputs, outputs, x: 40, y: 40, data: { geometry } });
  file.document.edges.push({ id: 'mesh-part', sourceNodeId: 'source', sourcePortId: 'geometry', targetNodeId: 'display', targetPortId: 'part' });
  return file;
}

export function createBlendExchange({ out, assets, catalog, bake, compile }) {
  async function temporary(work) {
    await mkdir(out, { recursive: true });
    const dir = await mkdtemp(join(out, '.blend-'));
    try { return await work(dir); } finally { await rm(dir, { recursive: true, force: true }); }
  }

  async function read(bytes) {
    if (!bytes.length || bytes.length > limit) throw new Error('Choose a nonempty Blender file up to 48 MiB');
    return temporary(async dir => {
      await writeFile(join(dir, 'input.blend'), bytes);
      await blender(bridge, 'read', dir);
      const lists = await Bun.file(join(dir, 'graphs.json')).json();
      const files = lists.map(list => graphFromList(list, catalog));
      if (!files.length) {
        const mesh = await readFile(join(dir, 'mesh.glb'));
        const id = 'blend-' + createHash('sha256').update(mesh).digest('hex');
        await mkdir(join(out, 'imports'), { recursive: true });
        await writeFile(join(out, 'imports', id + '.glb'), mesh);
        files.push(meshGraph(catalog, id));
      }
      const ids = new Set();
      for (const file of files) {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(file.documentId) || ids.has(file.documentId)) throw new Error('Invalid or duplicate Blender assembly ID');
        ids.add(file.documentId);
        file.exportedAt = new Date().toISOString();
        compile(JSON.stringify(file));
      }
      return { mode: lists.length ? 'procedural' : 'mesh', files };
    });
  }

  async function write(compiled) {
    const { nodes, edges } = compiled.file.document;
    const native = nodes.some(n => n.id === 'display') && nodes.every(n => supported.has(n.kind));
    const run = await bake(compiled, crypto.randomUUID());
    return temporary(async dir => {
      const result = join(dir, 'result.blend');
      if (native) {
        const { finishStock } = await import(join(assets, 'scripts/finish-stock.ts'));
        await finishStock(run, join(dir, 'models/model'));
        await writeFile(join(dir, 'model.workflow.json'), JSON.stringify(compiled.file));
        await blender(stock, assets, join(dir, 'models'), result, dir);
      } else {
        const manifest = Bun.file(join(run, 'manifest.json'));
        const products = await manifest.exists() ? (await manifest.json()).assets : [];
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
