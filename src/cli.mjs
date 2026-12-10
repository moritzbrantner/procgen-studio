import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { serveStudio } from './server.mjs';

const usage = 'bun src/cli.mjs [studio|editor|bake] --project <local adapter.mjs> [--workflow FILE] [--out DIR] [--port NUMBER]';
const standard = Object.fromEntries(['project', 'workflow', 'out', 'port'].map(key => [key, { type: 'string' }]));

export async function runStudio(args, defaultAdapter) {
  if (args.includes('--help') || (!args.length && !defaultAdapter)) { console.log(usage); return; }
  const action = args[0] && !args[0].startsWith('-') ? args.shift() : 'studio';
  if (!['studio', 'bake', 'editor'].includes(action)) throw new Error(usage);
  const discovery = parseArgs({ args, options: { project: { type: 'string' } }, strict: false, allowPositionals: true });
  const path = discovery.values.project ?? defaultAdapter;
  if (!path) throw new Error(usage);
  const adapter = await import(pathToFileURL(resolve(path)).href);
  const { values } = parseArgs({ args, options: { ...adapter.options, ...standard } });
  const port = Number(values.port ?? 4777);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Expected a local TCP port');
  const project = await adapter.openProject(values, resolve(import.meta.dir, '..'));
  const source = await readFile(values.workflow ?? project.workflow, 'utf8');
  const compiled = await project.compile(source);
  if (action === 'editor') {
    await mkdir(project.out, { recursive: true });
    const output = join(project.out, 'workflow.html');
    await Bun.write(output, project.author(compiled.file));
    console.log(output);
  } else if (action === 'bake') {
    const controller = new AbortController();
    const stop = () => controller.abort(new Error('Workflow interrupted'));
    const signals = project.supportsCancellation ? ['SIGINT', 'SIGTERM'] : [];
    for (const signal of signals) process.once(signal, stop);
    try {
      console.log(await project.bake(compiled, crypto.randomUUID(), line => console.error(line), { signal: controller.signal }));
    } finally { for (const signal of signals) process.removeListener(signal, stop); }
  } else {
    const server = serveStudio(project, compiled.file, port);
    console.log(new URL('/studio', server.url).href);
  }
}

if (import.meta.main) {
  runStudio(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
