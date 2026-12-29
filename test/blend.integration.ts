import { test, expect } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serveStudio } from '../src/server.ts';
import { openProject } from '../projects/geometry/project.ts';
import { graphFromList } from '../projects/geometry/catalog.ts';
import { stockKit } from '../projects/geometry/steampunk/kit.ts';
import { glbTriangles } from './geometry-glb.ts';
import type { SavedFile } from './graph.ts';

test('Blender group edits survive Studio exchange, ordinary scenes use evaluated mesh geometry', async () => {
  const out = await mkdtemp(join(tmpdir(), 'brasswater-'));
  let server: Bun.Server<undefined> | undefined;
  try {
    const project = await openProject({ out, 'producer-cache': process.env.GAME_PARTS_CACHE }, resolve(import.meta.dir, '..'));
    const files = stockKit().map(list => graphFromList(list, project.catalog));
    for (const file of files) project.compile(JSON.stringify(file));
    const cog = files.find(file => file.documentId === 'cog-10')!;
    server = serveStudio(project, cog, 0);
    const send = (action: string, body: BodyInit, origin = server!.url.origin) => fetch(new URL('/api/blend/' + action, server!.url), {
      method: 'POST', headers: { Origin: origin, 'Content-Type': action === 'import' ? 'application/octet-stream' : 'application/json' }, body,
    });
    expect((await send('import', 'bad', 'https://other.invalid')).status).toBe(403);
    expect((await send('import', 'bad')).status).toBe(400);
    const response = await send('export', JSON.stringify(cog));
    if (!response.ok) throw new Error(await response.text());
    expect(response.headers.get('X-Blender-Mode')).toBe('procedural');
    const path = join(out, 'edit.blend');
    await writeFile(path, new Uint8Array(await response.arrayBuffer()));
    const edit = Bun.spawnSync([process.env.ASSET_TOOLING_BLENDER!, '-b', '-t', '4', '--factory-startup', '--disable-autoexec',
      path, '--python-exit-code', '1', '--python-expr', `
import bpy
tree = next(t for t in bpy.data.node_groups if t.get('studio_id') == 'cog-10')
node = next(n for n in tree.nodes if n.label == 'Tooth array')
node.inputs['Count'].default_value = 13
node.location.x = 514
node.label = 'Edited teeth'
bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(location=(3,2,1))
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(join(out, 'cube.blend'))})
`]);
    if (edit.exitCode) throw new Error(edit.stdout.toString() + edit.stderr.toString());
    const imported = await send('import', await readFile(path));
    const { files: [updated] }: { files: [SavedFile] } = await imported.json();
    const teeth = updated.document.nodes.find(node => node.label === 'Edited teeth')!;
    expect(teeth.data.count).toBe(13);
    expect(teeth.x).toBe(514);
    expect(updated.document.edges).toEqual(cog.document.edges);
    const cube = await project.blend!.read(await readFile(join(out, 'cube.blend')));
    expect(cube.mode).toBe('mesh');
    const result = await project.blend!.write(project.compile(JSON.stringify(cube.files[0])));
    expect(result.mode).toBe('mesh');
    const again = await project.blend!.read(result.bytes);
    const id = again.files[0]!.document.nodes[0]!.data!.geometry;
    const triangles = glbTriangles(await readFile(join(out, 'imports', id + '.glb')));
    expect(triangles).toHaveLength(12);
    expect(Math.max(...triangles.flat().map(point => point[0]))).toBeCloseTo(4);
  } finally {
    server?.stop(true);
    await rm(out, { recursive: true, force: true });
  }
}, 240_000);
