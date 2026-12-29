import { mkdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { messageOf, type Project, type ProjectAdapter, type StudioValues } from './project.ts';
import { serveStudio } from './server.ts';
import { batchConcurrency, prepareBatch, runBatch } from './batches.ts';
import { formatValue, parseAxisArgument } from './variations.ts';

const usage = 'bun src/cli.ts [studio|editor|bake|import-blend|export-blend] [--blend FILE] --project <local adapter.ts> [--workflow FILE] [--out DIR] [--port NUMBER]\n' +
  '  bake --vary NODE.SETTING=VALUES [--vary …] [--concurrency N]   bake every combination, for example --vary terrain.worksSeed=77,78 --vary terrain.shorelineTrim=0..10:5\n' +
  '  publish --run <run> --release NAME [--dry-run]                 publish a finished run as its producer\'s release, or only build and compare the archive';
const standard = {
  project: { type: 'string' }, blend: { type: 'string' }, workflow: { type: 'string' }, out: { type: 'string' },
  port: { type: 'string' }, concurrency: { type: 'string' }, vary: { type: 'string', multiple: true },
} as const;
const publishing = { run: { type: 'string' }, release: { type: 'string' }, 'dry-run': { type: 'boolean' } } as const;
const actions = ['studio', 'bake', 'editor', 'publish', 'import-blend', 'export-blend'] as const;
type Action = (typeof actions)[number];
/** The Studio's own flags. `parseArgs` checked them against `standard` and `publishing`. */
type CliValues = StudioValues & {
  blend?: string; workflow?: string; out?: string; port?: string; concurrency?: string; vary?: string[];
  run?: string; release?: string; 'dry-run'?: boolean;
};

/** Runs `body` with a signal that Ctrl+C aborts. */
async function interruptible<Result>(message: string, body: (signal: AbortSignal) => Promise<Result>): Promise<Result> {
  const controller = new AbortController();
  const stop = () => controller.abort(new Error(message));
  const signals = ['SIGINT', 'SIGTERM'] as const;
  for (const signal of signals) process.once(signal, stop);
  try { return await body(controller.signal); } finally { for (const signal of signals) process.removeListener(signal, stop); }
}

async function bakeVariations(project: Project, source: string, values: CliValues, signal: AbortSignal) {
  const axes = (values.vary ?? []).map(parseAxisArgument);
  const concurrency = batchConcurrency(values.concurrency, project);
  const prepared = await prepareBatch(project, JSON.parse(source), axes);
  const id = crypto.randomUUID();
  console.error(`Baking ${prepared.variations.length} variations (batch ${id})`);
  const manifest = await runBatch(project, prepared, { id, concurrency, signal, emit: line => console.error(line) });
  for (const entry of manifest.variations) {
    const values = Object.entries(entry.values).map(([key, value]) => `${key}=${formatValue(value)}`).join(' ');
    const detail = entry.status === 'succeeded' && entry.runId ? join(project.out, 'runs', entry.runId) : entry.error ?? '';
    console.log([entry.status, values, detail].join('\t'));
  }
  console.error(`Batch manifest: ${join(project.out, 'batches', id + '.json')}`);
  console.error(`Compare in the local studio at /studio/compare?batch=${id}`);
  if (manifest.variations.some(entry => entry.status !== 'succeeded')) process.exitCode = 1;
}

const isAction = (name: string | undefined): name is Action => actions.some(action => action === name);

export async function runStudio(args: string[], defaultAdapter?: string) {
  if (args.includes('--help') || (!args.length && !defaultAdapter)) { console.log(usage); return; }
  const action = args[0] && !args[0].startsWith('-') ? args.shift() : 'studio';
  if (!isAction(action)) throw new Error(usage);
  const discovery = parseArgs({ args, options: { project: { type: 'string' } }, strict: false, allowPositionals: true });
  const path = discovery.values.project ?? defaultAdapter;
  if (typeof path !== 'string') throw new Error(usage);
  const adapter: ProjectAdapter = await import(pathToFileURL(resolve(path)).href);
  const values = parseArgs({ args, options: { ...adapter.options, ...standard, ...(action === 'publish' ? publishing : {}) } }).values as CliValues;
  const { run, release } = values;
  if (action === 'publish') {
    if (!run || !release) throw new Error('publish needs --run and --release\n' + usage);
    // A run given by its path, as bake prints it, also says which output directory it is in.
    if (/[\\/]/.test(run)) values.out ??= resolve(run, '../..');
  }
  const port = Number(values.port ?? 4777);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Expected a local TCP port');
  const project = await adapter.openProject(values, resolve(import.meta.dir, '..'));
  if (action === 'publish' && run && release) {
    const { publish } = project;
    if (!publish) throw new Error('This project publishes no releases');
    console.log(await interruptible('Publish interrupted', signal => publish(basename(run),
      { release, dryRun: values['dry-run'] === true }, line => console.error(line), { signal })));
    return;
  }
  const { blend } = project, blendFile = values.blend;
  const exchange = blend && blendFile ? { blend, path: blendFile } : undefined;
  if ((action === 'import-blend' || action === 'export-blend') && !exchange) throw new Error('Choose Geometry, set ASSET_TOOLING_BLENDER and supply --blend FILE');
  if (action === 'import-blend' && exchange) {
    const { files, mode } = await exchange.blend.read(await readFile(exchange.path));
    const directory = join(project.out, 'imports', crypto.randomUUID());
    await mkdir(directory, { recursive: true });
    for (const file of files) {
      const target = join(directory, file.documentId + '.workflow.json');
      await Bun.write(target, JSON.stringify(file));
      console.log(mode, target);
    }
    return;
  }
  const source = await readFile(values.workflow ?? project.workflow, 'utf8');
  if (values.vary?.length && action !== 'bake') throw new Error('--vary applies only to bake');
  if (values.concurrency !== undefined && !values.vary?.length) throw new Error('--concurrency applies only to --vary');
  if (values.vary?.length) {
    await interruptible('Variations interrupted', signal => bakeVariations(project, source, values, signal));
    return;
  }
  const compiled = await project.compile(source);
  if (action === 'export-blend' && exchange) {
    const { bytes, mode } = await exchange.blend.write(compiled);
    await Bun.write(exchange.path, bytes);
    console.log(mode, exchange.path);
    return;
  }
  if (action === 'editor') {
    await mkdir(project.out, { recursive: true });
    const output = join(project.out, 'workflow.html');
    await Bun.write(output, project.author(compiled.file));
    console.log(output);
  } else if (action === 'bake') {
    const controller = new AbortController();
    const stop = () => controller.abort(new Error('Workflow interrupted'));
    const signals = project.supportsCancellation ? ['SIGINT', 'SIGTERM'] as const : [];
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
  runStudio(process.argv.slice(2)).catch((error: unknown) => { console.error(messageOf(error)); process.exitCode = 1; });
}
