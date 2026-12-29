import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { openProject } from './project.ts';
import { pinnedCheckout } from '../../src/producers.ts';
import { fixtureCatalog } from './catalog-fixture.ts';
import type { SavedFile } from '../../test/graph.ts';

const studio = resolve(import.meta.dir, '../..');
const editor = resolve(process.env.WORKFLOW_EDITOR_TEST_DIR ?? pinnedCheckout('workflow-editor'));
const runner = resolve(process.env.WORKFLOW_RUNNER_TEST_DIR ?? pinnedCheckout('workflow-runner'));
const testProject = test.skipIf(!existsSync(join(editor, 'dist/react.js')) || !existsSync(join(runner, 'dist/index.js')));
type Settlement = Awaited<ReturnType<typeof openProject>>;
type Product = { assetId: string; generation: { executed: number }; files: Record<string, { path: string; sha256: string }> };
const receipt = (root: string): Promise<{ products: Product[] }> => Bun.file(join(root, 'workflow.receipt.json')).json();
const readGraph = (filename: string): Promise<SavedFile> => Bun.file(join(import.meta.dir, filename)).json();

// A protocol fixture for repeatable host failure and cancellation tests. Real Blender parity is covered separately.
const fakeProducer = String.raw`
import {createHash} from 'node:crypto';
import {join, basename} from 'node:path';
const full = ${JSON.stringify(fixtureCatalog)};
const args = process.argv.slice(2);
if (args[0] === 'catalog') { console.log(JSON.stringify(full)); process.exit(0); }
const value = key => args[args.indexOf(key) + 1];
const id = value('--prop'), root = value('--out'), cropSeed = args.includes('--crop-seed') ? Number(value('--crop-seed')) : undefined;
const furniture = args.includes('--settings') ? JSON.parse(value('--settings')) : undefined;
const settings = { ...(cropSeed === undefined ? {} : {cropSeed}), ...(furniture === undefined ? {} : {furniture}) };
const asset = full.assets.find(entry => entry.id === id);
if (!asset) throw new Error('Fixture received an unknown prop');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const describe = bytes => ({sha256:sha(bytes),byteLength:bytes.length});
const mode = await Bun.file(join(process.cwd(),'mode')).text().catch(()=>'');
if (mode === 'cancel') {
  const child = Bun.spawn(['bash','-c','sleep 0.6 && touch "$1"', 'fixture-child', join(root,'escaped')]);
  await Bun.write(join(root,'started'),'running');
  await child.exited;
  throw new Error('The caller did not cancel its producer');
}
const cacheKey = sha(JSON.stringify({id,...settings})), hit = Bun.file(join(root,'cache-'+cacheKey));
const reused = Number(await hit.exists());
await Bun.write(hit,'cached');
const source = {script:'a.py',sha256:sha('fixture a'),outpost:{script:'b.py',sha256:sha('fixture b')},common:{script:'c.py',sha256:sha('fixture c')},blenderVersion:'1.0.0'};
if (mode === 'source') source.sha256 = 'f'.repeat(64);
const recipe = {schema:'settlement-prop-recipe-v1',prop:id,...settings,source};
const descriptor = {key:asset.key,role:id,family:asset.family,triangles:2,bounds:{min:[0,0,0],max:[1,1,1]},footprint:{width:1,height:1,depth:1}};
if (mode === 'descriptor') descriptor.family = 'forged';
const glb = Buffer.alloc(60);
glb.write('glTF'); glb.writeUInt32LE(2,4); glb.writeUInt32LE(glb.length,8);
glb.write(sha(JSON.stringify({id,...settings})).slice(0,40),20);
const rawDigest = sha('sample raw glb:' + cacheKey);
if (mode === 'furniture-recipe') recipe.furniture = {...furniture,runner:!furniture.runner};
const lineage = {recipe,prop:{...describe(glb), metadata:{sourceSha256:rawDigest}}};
const receipt = {schemaVersion:2,assetId:asset.key,inputs:Object.fromEntries(Object.entries({script:source,outpost:source.outpost,common:source.common}).map(([name,data])=>[name,{path:basename(data.script),sha256:data.sha256}])),parameters:{arguments:{schemaVersion:1,prop:id,...settings},blenderVersion:source.blenderVersion},output:{path:'settlement.glb',sha256:rawDigest}};
if (mode === 'furniture-provenance') receipt.parameters.arguments.furniture = {...furniture,runner:!furniture.runner};
const artifacts={}, abi={};
for(const [name,body] of Object.entries({recipe,descriptor,lineage,receipt})){
  const path=join(root,name+'.json'), bytes=Buffer.from(JSON.stringify(body));
  await Bun.write(path,bytes); abi[name]=path; artifacts[name]=describe(bytes);
}
const tar=join(root,'asset.tar'), tarBody=Buffer.from('fixture tar:'+cacheKey), modelPath=join(root,'preview.glb');
await Bun.write(tar,tarBody); await Bun.write(modelPath,glb);
if(mode==='corrupt') await Bun.write(modelPath,'invalid glb');
console.log(JSON.stringify({...abi,artifacts,tar,tarSha256:sha(tarBody),tarByteLength:tarBody.length,model:{path:modelPath,...describe(glb),triangles:2,materials:['fixture']},generation:{executed:1-reused,reused,cacheKey},blenderVersion:source.blenderVersion,producerRevision:'fixture'}));
`;

async function usingProject(action: (opened: { project: Settlement; assets: string; out: string }) => Promise<void>) {
  const root = await mkdtemp('/dev/shm/settlement-test-');
  const assets = join(root, 'assets'), out = join(root, 'out');
  try {
    await mkdir(join(assets, 'scripts'), { recursive: true });
    await Bun.write(join(assets, 'scripts/build-settlement-props.ts'), fakeProducer);
    for (const source of ['a','b','c']) await Bun.write(join(assets, source + '.py'), 'fixture ' + source);
    const project = await openProject({ out, 'asset-tooling': assets, 'workflow-editor': editor, 'workflow-runner': runner }, studio);
    await action({ project, assets, out });
  } finally { await rm(root, { recursive: true, force: true }); }
}

function selected(file: SavedFile, ids: readonly string[]) {
  const copy = structuredClone(file);
  copy.document.edges = copy.document.edges.filter(edge => ids.includes(edge.sourceNodeId));
  return copy;
}

const compile = (project: Settlement, file: SavedFile) => project.compile(JSON.stringify(file));

testProject('compiles all shipped examples and rejects forged types, settings and connections', async () => {
  await usingProject(async ({ project }) => {
    for (const name of ['workflow.json', 'furniture.workflow.json', 'parametric-furniture.workflow.json', 'market.workflow.json']) {
      const { graph } = compile(project, await readGraph(name));
      expect(graph.edges.length).toBeGreaterThan(1);
    }
    const example = await readGraph('workflow.json');
    const forged = structuredClone(example);
    forged.document.nodes.find(node => node.id === 'crate')!.kind = 'settlement.props.forged';
    expect(() => compile(project, forged)).toThrow(/unsupported settlement node/i);
    const parameter = structuredClone(example);
    parameter.document.nodes.find(node => node.id === 'crate')!.data = { width: 7 };
    expect(() => compile(project, parameter)).toThrow(/unsupported parameter/i);
    const wrongType = structuredClone(example);
    wrongType.document.nodes.find(node => node.id === 'crate')!.outputs[0]!.type = { kind: 'string' };
    expect(() => compile(project, wrongType)).toThrow(/invalid ports/i);
    const broken = selected(example, []);
    expect(() => compile(project, broken)).toThrow(/at least one/i);
  });
}, 20_000);

testProject('saved and authored graphs replay selected props, regenerate only edited settings, and fail closed on missing or corrupt artifacts', async () => {
  await usingProject(async ({ project }) => {
    const file = selected(await readGraph('workflow.json'), ['vegetable-bed', 'crate']);
    const original = compile(project, file);
    const html = project.author(original.file);
    const embedded = html.match(/id="workflow-data">([^<]*)<\/script>/)?.[1];
    expect(project.compile(embedded!).graph).toEqual(original.graph);
    const id = crypto.randomUUID();
    const first = await project.bake(original, id);
    const before = (await receipt(first)).products;
    expect(before.map(product => [product.assetId, product.generation.executed])).toEqual([['vegetable-bed', 1], ['crate', 1]]);
    const restored = await project.completed(id);
    expect(restored!.assetOutputs).toHaveLength(2);
    expect(Object.keys(restored!.assetOutputs![0]!).sort()).toEqual(['archive', 'descriptor', 'key', 'model', 'provenance', 'recipe']);
    const edited: SavedFile = await Bun.file(join(first, 'workflow.json')).json();
    edited.document.nodes.find(node => node.id === 'vegetable-bed')!.data.cropSeed = 81;
    const second = await project.bake(compile(project, edited), crypto.randomUUID());
    const after = (await receipt(second)).products;
    expect(after.map(product => [product.assetId, product.generation.executed])).toEqual([['vegetable-bed', 1], ['crate', 0]]);
    expect(after[0]!.files.model!.sha256).not.toEqual(before[0]!.files.model!.sha256);
    expect(after[1]!.files.model!.sha256).toEqual(before[1]!.files.model!.sha256);
    const glb = join(first, before[0]!.files.model!.path);
    await Bun.write(glb, 'corrupt');
    await expect(project.completed(id)).rejects.toThrow(/corrupt settlement run artifact/i);
    await rm(glb);
    await expect(project.completed(id)).rejects.toThrow(/ENOENT/i);
  });
}, 20_000);


testProject('furniture settings reach the selected producer and verify against recipe and provenance', async () => {
  await usingProject(async ({ project, assets }) => {
    const example = await readGraph('parametric-furniture.workflow.json');
    const authored = selected(example, ['runner-table']);
    const built = await project.bake(compile(project, authored), crypto.randomUUID());
    const [product] = (await receipt(built)).products as [Product];
    const recipe = await Bun.file(join(built, product.files.recipe!.path)).json();
    expect(recipe.furniture).toMatchObject({ length: 1.75, runner: true, plankCount: 5, beamThickness: 0.09 });
    const provenance = await Bun.file(join(built, product.files.provenance!.path)).json();
    expect(provenance.parameters.arguments).toEqual({ schemaVersion: 1, prop: 'table', furniture: recipe.furniture });
    for (const [mode, error] of [['furniture-recipe', /invalid settlement recipe/i],
      ['furniture-provenance', /invalid settlement generation receipt/i]] as const) {
      await Bun.write(join(assets, 'mode'), mode);
      const id = crypto.randomUUID();
      await expect(project.bake(compile(project, authored), id)).rejects.toThrow(error);
      expect(await project.completed(id)).toBeUndefined();
    }
  });
}, 20_000);

testProject('invalid producer output fails atomically and abort stops descendants with no completed run', async () => {
  await usingProject(async ({ project, assets, out }) => {
    const graph = compile(project, selected(await readGraph('workflow.json'), ['crate']));
    for (const [mode, error] of [['source', /source changed/], ['descriptor', /invalid settlement descriptor/i], ['corrupt', /differs from its declared output/]] as const) {
      await Bun.write(join(assets, 'mode'), mode);
      const id = crypto.randomUUID();
      await expect(project.bake(graph, id)).rejects.toThrow(error);
      expect(await project.completed(id)).toBeUndefined();
      expect((await readdir(out)).some(name => name.startsWith('.building-'))).toBe(false);
    }
    await Bun.write(join(assets, 'mode'), 'cancel');
    const abort = new AbortController(), id = crypto.randomUUID();
    const done = project.bake(graph, id, () => {}, { signal: abort.signal }).then(() => null, (error: unknown) => error);
    const workspace = join(out, '.asset-workspaces/crate');
    for (let attempts = 0; attempts < 100 && !existsSync(join(workspace, 'started')); attempts++) await Bun.sleep(10);
    expect(existsSync(join(workspace, 'started'))).toBe(true);
    abort.abort(new Error('test cancellation'));
    expect(await done).toMatchObject({ message: 'test cancellation' });
    await Bun.sleep(700);
    expect(existsSync(join(workspace, 'escaped'))).toBe(false);
    expect(await project.completed(id)).toBeUndefined();
    expect(await readdir(join(out, 'runs'))).toEqual([]);
  });
}, 20_000);
