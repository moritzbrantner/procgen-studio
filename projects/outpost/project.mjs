import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { buildAuthor } from '../../src/author.mjs';
import { houseSettings, nodeTemplates } from './catalog.ts';

export const options = Object.fromEntries(['asset-tooling', 'workflow-editor', 'workflow-runner'].map(key => [key, { type: 'string' }]));
const maxDocumentBytes = 256 * 1024;
const save = (path, value) => Bun.write(path, JSON.stringify(value, null, 2) + '\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const load = (root, name) => import(pathToFileURL(join(root, 'dist', name + '.js')).href);

function preview(plan, request) {
  const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const w = plan.footprint.width / 2 + 1, d = plan.footprint.depth / 2 + 1;
  const scale = 48;
  const floor = (plan.floor?.tiles ?? []).map(tile => {
    const [x, , z] = tile.translation, [sx, , sz] = tile.scale;
    return `<rect x="${(x - sx / 2 + w) * scale}" y="${(d - z - sz / 2) * scale}" width="${sx * scale}" height="${sz * scale}" fill="#c79b61" stroke="#946d42" stroke-width=".5"/>`;
  }).join('');
  const widths = { wall: 2, 'wall-half': 1, 'wall-window': 2, 'wall-door': 2, 'wall-hearth': 3, 'partition-door': 7 };
  const walls = plan.items.map(item => {
    const key = item.key.replace('outpost.kit.', ''), width = widths[key];
    if (!width) return '';
    const angle = item.yawDegrees * Math.PI / 180, [x, , z] = item.translation;
    const dx = Math.cos(angle) * width / 2, dz = -Math.sin(angle) * width / 2;
    const colour = key === 'wall-door' ? '#b54d29' : key === 'wall-window' ? '#4389a5' : '#383329';
    return `<line x1="${(x - dx + w) * scale}" y1="${(d - z + dz) * scale}" x2="${(x + dx + w) * scale}" y2="${(d - z - dz) * scale}" stroke="${colour}" stroke-width="7" stroke-linecap="square"/>`;
  }).join('');
  const entry = plan.entry?.threshold ?? plan.steps[0]?.translation;
  const door = entry ? `<circle cx="${(entry[0] + w) * scale}" cy="${(d - entry[2]) * scale}" r="5" fill="#b54d29"/>` : '';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Outpost house plan</title><style>body{font:16px system-ui;margin:2rem;color:#222}svg{max-width:100%;height:auto;background:#ece9df;border:1px solid #bbb} .legend{display:flex;gap:1.5rem;flex-wrap:wrap}</style><h1>Outpost house plan</h1><p>${escape(request.variant)} · ${escape(request.set.entryProfile)} entry · ${escape(request.set.flooring)} floor</p><p>Top-down projection of producer module transforms; the entrance faces the top of the drawing. This is a plan diagram, not a rendered building.</p><div class="legend"><span>Dark: wall</span><span>Blue: window</span><span>Orange: doorway</span><span>Wood: plank panels</span></div><svg role="img" aria-label="Outpost house plan" viewBox="0 0 ${w * 2 * scale} ${d * 2 * scale}">${floor}${walls}${door}</svg><p><a href="workflow.html">Edit this workflow</a></p></html>`;
}

export async function openProject(values, studio) {
  const workspace = resolve(studio, '..');
  const editor = resolve(values['workflow-editor'] ?? join(workspace, 'workflow-editor'));
  const runnerRoot = resolve(values['workflow-runner'] ?? join(workspace, 'workflow-runner'));
  const assets = resolve(values['asset-tooling'] ?? join(workspace, 'asset-tooling'));
  const out = resolve(values.out ?? join(studio, 'artifacts/outpost'));
  const [persistence, compiler, core, runtime, author] = await Promise.all([
    load(editor, 'persistence'), load(editor, 'compiler'), load(editor, 'core'), load(runnerRoot, 'index'),
    buildAuthor({ editor, catalog: join(import.meta.dir, 'catalog.ts'), project: {
      title: 'Outpost house workflow', catalogName: 'Outpost', saveName: 'outpost.workflow.json', graphLabel: 'Outpost workflow graph',
      hostedHint: 'Choose a house family, entry and floor, then run the workflow.',
      offlineHint: 'Edit the house plan and save the workflow for the local studio.',
      viewerAction: 'Open house plan',
    } }),
  ]);
  function compile(text) {
    if (Buffer.byteLength(text) > maxDocumentBytes) throw new Error('Workflow exceeds 256 KiB');
    const file = persistence.parseWorkflowEditorDocumentFile(text);
    const document = persistence.restoreWorkflowEditorDocumentFile(file).document;
    if (document.nodes.length !== 2 || document.edges.length !== 1) throw new Error('Connect exactly one house to one preview');
    for (const template of nodeTemplates) {
      const matches = document.nodes.filter(node => node.kind === template.kind);
      if (matches.length !== 1) throw new Error('Connect exactly one house to one preview');
      const node = matches[0];
      if (node.workflowRef || node.composition) throw new Error('Unsupported node composition');
      for (const side of ['inputs', 'outputs']) {
        if (!isDeepStrictEqual(node[side], template[side] ?? [])) throw new Error('Invalid ports on ' + node.label);
      }
      if (node.kind === 'outpost.house') houseSettings(node.data);
      else if (!isDeepStrictEqual(node.data, {})) throw new Error('Preview has no settings');
    }
    const house = document.nodes.find(node => node.kind === 'outpost.house');
    const viewer = document.nodes.find(node => node.kind === 'outpost.preview');
    const edge = document.edges[0];
    if (edge.sourceNodeId !== house.id || edge.sourcePortId !== 'plan' || edge.targetNodeId !== viewer.id || edge.targetPortId !== 'plan') throw new Error('Connect the house plan to the preview');
    const incompatible = core.analyzeWorkflowEditorPortTypes(document).find(item => item.type === 'incompatible-port-type');
    if (incompatible) throw new Error('Incompatible workflow connection');
    return { file: { ...file, document }, graph: compiler.compileWorkflowEditorDocument(document) };
  }
  async function bake({ file, graph }, id, notify = () => {}) {
    const stage = join(out, '.building-' + id), target = join(out, 'runs', id);
    await mkdir(join(out, 'runs'), { recursive: true });
    await mkdir(stage);
    try {
      const runner = runtime.createWorkflowRunner();
      runner.registerExecutor('outpost.house', async ({ node }) => {
        const settings = houseSettings(node.data);
        const request = { variant: settings.family, set: { entryProfile: settings.entry, flooring: settings.flooring, partition: null } };
        notify('Plan the house with Asset Tooling');
        const child = Bun.spawn(['bun', join(assets, 'scripts/build-outpost-house.ts'), 'plan'], { cwd: assets, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
        child.stdin.write(JSON.stringify({ requests: [request] })); child.stdin.end();
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        if (code !== 0) throw new Error('Outpost planner failed: ' + stderr.trim());
        const { plans } = JSON.parse(stdout);
        if (!Array.isArray(plans) || plans.length !== 1 || !plans[0]?.plan) throw new Error('Invalid Outpost planner response');
        await save(join(stage, 'recipe.json'), request);
        await save(join(stage, 'plan.json'), plans[0]);
        return { outputs: { plan: { kind: 'outpost.request', request, result: plans[0] } } };
      });
      runner.registerExecutor('outpost.preview', async ({ inputs }) => {
        notify('Render the plan');
        await Bun.write(join(stage, 'explore.html'), preview(inputs.plan.result.plan, inputs.plan.request));
        return { outputs: {} };
      });
      const request = { runId: id, workflow: graph, input: {} };
      const result = await runner.dispatch(request);
      if (result.status !== 'succeeded') throw new Error(result.error?.message ?? 'Workflow failed');
      await save(join(stage, 'workflow.json'), file);
      await Bun.write(join(stage, 'workflow.html'), author(file));
      await save(join(stage, 'workflow.receipt.json'), { evidence: runtime.createWorkflowRunEvidence(request, result),
        workflowSha256: hash(await readFile(join(stage, 'workflow.json'))), planSha256: hash(await readFile(join(stage, 'plan.json'))),
        recipeSha256: hash(await readFile(join(stage, 'recipe.json'))) });
      await rename(stage, target);
      return target;
    } finally { await rm(stage, { recursive: true, force: true }); }
  }
  async function completed(id) {
    const receipt = Bun.file(join(out, 'runs', id, 'workflow.receipt.json'));
    if (!await receipt.exists()) return undefined;
    const prefix = `/runs/${id}/`;
    return { status: 'succeeded', events: [], viewer: prefix + 'explore.html', receipt: prefix + 'workflow.receipt.json',
      assetOutputs: [{ key: 'outpost-plan', archive: prefix + 'plan.json', recipe: prefix + 'recipe.json' }] };
  }
  return { out, workflow: join(import.meta.dir, 'workflow.json'), maxDocumentBytes, author, compile, bake, completed };
}
