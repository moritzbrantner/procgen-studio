// Runs a Worldgen graph in a page: the graph, the checks and the viewer of the local adapter, with Worldgen's WebAssembly in
// place of its command. build-page-worker.ts bundles it.
import * as compiler from '@moritzbrantner/workflow-editor/compiler';
import * as core from '@moritzbrantner/workflow-editor/core';
import * as persistence from '@moritzbrantner/workflow-editor/persistence';
import * as runtime from '@moritzbrantner/workflow-runner';
import loadWorldgen, { produce } from 'worldgen-plan-wasm';
import { linkTo, serveRuns, type PageFile } from '../../src/page-run.ts';
import { outputs } from './catalog.ts';
import { createCompiler, runGraph } from './graph.ts';
import { buildPlanViewer } from './viewer.ts';
import { checkPlan, type Manifest } from './world.ts';

const compile = createCompiler({ persistence, compiler, core });

serveRuns(async (text, notify) => {
  const compiled = compile(text);
  await loadWorldgen({ module_or_path: new URL('worldgen_plan_wasm_bg.wasm', import.meta.url) });
  const files: Record<string, PageFile> = {};
  const save = (path: string, value: unknown) => {
    files[path] = { bytes: new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n'), type: 'application/json' };
  };
  const { world } = await runGraph(compiled, crypto.randomUUID(), { runtime, notify, async produce(request) {
    const plan = produce(JSON.stringify(request));
    try {
      const manifest: Manifest = JSON.parse(plan.manifest);
      const checked = await checkPlan(async path => {
        const bytes = plan.file(path);
        if (!bytes) throw new Error('Worldgen wrote no ' + path);
        files[path] = { bytes, type: path.endsWith('.png') ? 'image/png' : 'application/json' };
        return bytes;
      }, request, manifest);
      save('request.json', request);
      save('manifest.json', manifest);
      return checked;
    } finally { plan.free(); }
  } });
  files['explore.html'] = { bytes: new TextEncoder().encode(buildPlanViewer(world, linkTo)), type: 'text/html' };
  return { files, viewer: 'explore.html', assetOutputs: [
    ...outputs.map(({ key, path }) => ({ key, archive: path })),
    { key: 'worldgen-studio', recipe: 'request.json', descriptor: 'manifest.json' },
  ] };
});
