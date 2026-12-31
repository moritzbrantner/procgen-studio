import { readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createRequire } from 'node:module';

// Derived from MMORPG r077-workflow author, Copyright (c) 2026 Moritz Brantner, MIT.
const defaults = {
  title: 'Procedural workflow', graphLabel: 'Workflow graph', catalogName: 'project', saveName: 'workflow.json',
  hostedHint: 'Select a node to edit its settings, then run the workflow.',
  offlineHint: 'Select a node to edit its settings. Save the workflow to run it in the local studio.',
  restored: 'Restored completed run.', building: 'Running and verifying the workflow…',
  built: 'Verified output built.', buildFailed: 'The run failed. Review the run events.',
  buildAction: 'Run workflow', buildingAction: 'Running…', viewerAction: 'Open viewer',
  offlineAction: 'Download offline output',
};
/** The editor's wording for one project. The optional texts also switch on what they name. */
export type Presentation = typeof defaults & {
  maxDocumentBytes?: string;
  blend?: string;
  previewAction?: string;
  nodeViewerAction?: string;
  /** The worker that runs the project's graphs in the page itself, by its address from the page (`page-run.ts`). */
  runInPage?: string;
};
/** `editor` is a built Workflow Editor checkout. The catalog is a module on disk or, when it is generated, its source. */
export type AuthorConfig = {
  editor: string;
  catalog?: string;
  catalogSource?: string;
  project?: Partial<Presentation>;
};

const editorModule = /^@moritzbrantner\/workflow-editor\/(compiler|core|react|persistence|layout)$/;
const editorPath = (editor: string, module: string) => join(editor, 'dist', module.split('/').pop() + '.js');

/** Bundle a viewer's script for a page that embeds it. */
export async function bundleViewer(entry: string, what: string): Promise<string> {
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', minify: true });
  const [output] = result.outputs;
  if (!result.success || !output) throw new Error(`Could not build the ${what}: ` + result.logs.join('\n'));
  return (await output.text()).replaceAll('</script', '<\\/script');
}

/** Bundle a project's page worker, a module script. `modules` are the ones it imports by name, by their path. */
export async function bundleWorker(entry: string, { editor, runner, modules }: { editor: string; runner: string; modules: Record<string, string> }): Promise<string> {
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'esm', minify: true, plugins: [{ name: 'page-worker', setup(build) {
    build.onResolve({ filter: editorModule }, ({ path }) => ({ path: editorPath(editor, path) }));
    build.onResolve({ filter: /^@moritzbrantner\/workflow-runner$/ }, () => ({ path: join(runner, 'dist/index.js') }));
    build.onResolve({ filter: /^[\w-]+$/ }, ({ path }) => modules[path] ? { path: modules[path] } : undefined);
  } }] });
  const [output] = result.outputs;
  if (!result.success || !output) throw new Error('Could not build the page worker: ' + result.logs.join('\n'));
  return output.text();
}

// A trusted project supplies its catalog and presentation; workflow data stays untrusted.
export async function buildAuthor(config: AuthorConfig): Promise<(file: object) => string> {
  if (!isAbsolute(config.editor) || (config.catalog !== undefined && !isAbsolute(config.catalog))) throw new Error('Editor and catalog must be absolute paths');
  const { catalogSource } = config;
  if (catalogSource !== undefined && typeof catalogSource !== 'string') throw new TypeError('Catalog source must be a string');
  const generatedPath = join(config.catalog ? dirname(config.catalog) : import.meta.dir, '.procgen-catalog.generated.ts');
  const catalogPath = catalogSource === undefined ? config.catalog : generatedPath;
  if (!catalogPath) throw new Error('The project must supply a catalog');
  const project: Presentation = { ...defaults, ...config.project };
  if (Object.values(project).some(value => typeof value !== 'string')) throw new TypeError('Project presentation values must be strings');
  const require = createRequire(join(config.editor, 'package.json'));
  const entry = join(import.meta.dir, 'editor.tsx');
  const bundle = await Bun.build({
    entrypoints: [entry], target: 'browser', minify: true, metafile: true,
    define: { 'process.env.NODE_ENV': JSON.stringify('production'), __dirname: JSON.stringify('/studio'), __filename: JSON.stringify('/studio/editor.js') },
    plugins: [{ name: 'project-workbench', setup(build) {
      build.onResolve({ filter: /^procgen:catalog$/ }, () => ({ path: catalogPath }));
      if (catalogSource !== undefined) build.onLoad({ filter: /\.procgen-catalog\.generated\.ts$/ }, ({ path }) =>
        path === generatedPath ? { contents: catalogSource, loader: 'ts' } : undefined);
      build.onResolve({ filter: /^procgen:project$/ }, () => ({ path: 'presentation', namespace: 'procgen-project' }));
      build.onLoad({ filter: /.*/, namespace: 'procgen-project' }, () => ({ contents: 'export default ' + JSON.stringify(project), loader: 'js' }));
      build.onResolve({ filter: editorModule }, ({ path }) => ({ path: editorPath(config.editor, path) }));
      build.onResolve({ filter: /^@moritzbrantner\/ui$/ }, ({ path }) => ({ path: Bun.resolveSync(path, config.editor) }));
      build.onResolve({ filter: /^(react|react-dom)(\/.*)?$/ }, ({ path }) => ({ path: require.resolve(path) }));
    } }],
  });
  const js = bundle.outputs.find(output => output.kind === 'entry-point');
  if (!bundle.success || !js || !bundle.metafile) throw new Error(bundle.logs.join('\n'));
  const cssDir = join(config.editor, 'examples/workbench/dist/assets');
  const cssFiles = (await readdir(cssDir).catch((): string[] => [])).filter(path => path.endsWith('.css')).sort();
  if (!cssFiles.length) throw new Error('Build the Workflow Editor stylesheet with bun run example:build in ' + config.editor);
  const css = (await Promise.all(cssFiles.map(name => readFile(join(cssDir, name), 'utf8')))).join('\n');
  const html = await readFile(join(import.meta.dir, 'editor.html'), 'utf8');
  const packages = new Set([config.editor]);
  for (const input of Object.keys(bundle.metafile.inputs)) {
    const path = resolve(input);
    const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path);
    if (match?.[1]) packages.add(match[1]);
  }
  const notices: string[] = [];
  const ownLicense = await readFile(join(import.meta.dir, '../LICENSE'), 'utf8').catch(() => '');
  if (ownLicense) notices.push(ownLicense);
  for (const dir of [...packages].sort()) {
    const files = (await readdir(dir)).filter(name => /^(license|copying|notice)(?:$|[.-])|^thirdpartynotice/i.test(name)).sort();
    for (const name of files) notices.push(await readFile(join(dir, name), 'utf8'));
  }
  const inline = (source: string) => source.replace(/<\/script/gi, '<\\/script');
  const script = inline(await js.text());
  const licenses = inline(notices.join('\n\n'));
  const title = project.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;');
  return file => html.replace('<!-- project-title -->', () => title).replace('<style>', () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style><style>')
    .replace('<!-- workflow-data -->', () => JSON.stringify(file).replaceAll('<', '\\u003c'))
    .replace('<!-- application -->', () => '<script type="module">' + script + '</script><script type="text/plain" id="third-party-licenses">' + licenses + '</script>');
}
