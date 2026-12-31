// Assemble the Pages site: bun scripts/pages.ts SHOWCASE_DIRECTORY
// The showcase holds finished runs. This adds navigation and page details around them and leaves the runs unchanged.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createGeometryCatalog, graphFromList, type Finish } from '../projects/geometry/catalog.ts';
import type { Listing } from '../projects/geometry/contract.ts';
import { buildEditor as buildGeometryEditor } from '../projects/geometry/project.ts';
import { assemblyLists } from '../projects/geometry/steampunk/assemblies.ts';
import { linkFamilies } from '../projects/geometry/stock-families.ts';
import { inspect } from '../src/inspection/compare.ts';
import type { WorkflowNode } from '../src/project.ts';
import { brasswater, exampleOf, examples, renderGallery, studies, studyContent, type Example, type ExampleId } from '../site/gallery.ts';
import { plans, readExample, type PlanId } from '../site/plans.ts';
import { openProducers } from '../src/producers.ts';
import { parseGuide, renderGuide } from './guide.ts';

const root = resolve(import.meta.dir, '..');
const site = join(root, 'site');
const address = new URL('https://moritzbrantner.github.io/procgen-studio/');
const setup = 'https://github.com/moritzbrantner/procgen-studio#set-up';

type PageNode = Pick<WorkflowNode, 'x' | 'y' | 'label' | 'kind'>;

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
  const value = values[key];
  if (value === undefined) throw new Error(`No value for {{${key}}}`);
  return String(value);
});

function pageHead({ title, description, path, cover }: { title: string; description: string; path: string; cover: string }) {
  const text = Bun.escapeHTML(description);
  return `<title>${Bun.escapeHTML(title)} · Procgen Studio</title>
  <meta name="description" content="${text}">
  <link rel="icon" href="../icon.svg" type="image/svg+xml">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${Bun.escapeHTML(title)}">
  <meta property="og:description" content="${text}">
  <meta property="og:url" content="${address}${path}">
  <meta property="og:image" content="${address}${cover}">
  <meta name="twitter:card" content="summary_large_image">`;
}
const frame = '<link rel="stylesheet" href="../frame.css"><script defer src="../frame.js"></script>';
const back = '<a href="../">← Procgen Studio</a>';

function decorate(html: string, head: string, body: string) {
  for (const [pattern, name] of [[/<title>.*?<\/title>/, 'title'], [/<\/head>/, 'head'], [/<body>/, 'body']] as const)
    if (!pattern.test(html)) throw new Error(`The showcase page has no ${name}.`);
  // The frame's stylesheet comes last so that it can make room for the bar.
  return html.replace(/<title>.*?<\/title>/, () => head).replace('</head>', () => frame + '</head>').replace('<body>', () => body);
}

export function decorateViewer(html: string, id: ExampleId) {
  const example = exampleOf(id);
  return decorate(html, pageHead({ ...example, title: `${example.name} in 3D`, path: `${id}/` }),
    `<body class="ps-${id}"><nav class="ps-bar" aria-label="Procgen Studio">${back}<p>${example.hint}</p><a href="workflow.html">See its graph</a></nav>`);
}

export function decorateWorkflow(html: string, id: ExampleId, workflow: SavedGraph) {
  return graphPage(html, id, exampleOf(id), workflow, 'See the result in 3D');
}

type SavedGraph = { document: { nodes: PageNode[] } };
function graphPage(html: string, id: string, example: Pick<Example, 'name' | 'cover'>, workflow: SavedGraph, result: string, runs = false) {
  const steps = workflow.document.nodes.toSorted((a, b) => a.x - b.x || a.y - b.y)
    .map(node => `<li>${Bun.escapeHTML(node.label ?? node.kind ?? 'Step')}</li>`).join('');
  return decorate(html, pageHead({ title: `${example.name}: the graph`, path: `${id}/workflow.html`, cover: example.cover,
    description: `Edit the steps and settings for ${example.name} in the browser${runs ? ', run the graph' : ''} and save the graph as a file.` }),
  `<body class="ps-workflow"><nav class="ps-bar" aria-label="Procgen Studio">${back}<p>${runs ? `Edit the graph for “${Bun.escapeHTML(example.name)}” and run it here. Your computer does the work.`
    : `Edit and save the graph for “${Bun.escapeHTML(example.name)}” here. Building a new result needs <a href="${setup}">Studio on your computer</a>.`}</p><a href="./">${result}</a></nav>
<section class="ps-narrow"><h2>The graph editor needs a wider screen</h2><p>Open this page on a computer to change settings and save the graph. It has these steps:</p><ul>${steps}</ul><button type="button" id="ps-show-editor">Show the editor anyway</button></section>`);
}

export function renderLoader(template: string, id: ExampleId, { bytes, transfer }: { bytes: number; transfer: number }) {
  const example = exampleOf(id);
  if (!example.download) throw new Error(`${example.name} has no scene to load`);
  const head = pageHead({ ...example, title: `${example.name} in 3D`, path: `${id}/` });
  // The scene's own panel already links to the graph.
  const body = `<body class="ps-${id}"><nav class="ps-bar" aria-label="Procgen Studio">${back}</nav>`;
  return fill(template, {
    head, sceneFrame: JSON.stringify({ head: head + frame, body }).replaceAll('<', '\\u003c'), cover: example.cover, name: example.name, hint: example.hint,
    size: megabytes(transfer), bytes, file: example.download,
  });
}

async function writePlans(out: string, checkouts: Parameters<NonNullable<(typeof plans)[PlanId]['worker']>>[0]) {
  for (const project of Object.keys(plans) as PlanId[]) {
    const plan = plans[project];
    // Both examples of a plan share the worker, so its address goes by way of the site's root.
    const worker = plan.worker && `../${project}/run/${await plan.worker(checkouts, join(out, project, 'run'))}`;
    const author = await plan.editor(checkouts['workflow-editor'], worker);
    const load = async (id: string) => {
      const directory = join(out, id);
      await mkdir(directory, { recursive: true });
      for (const file of ['workflow.json', ...plan.files]) {
        await cp(join(site, 'runs', id, file), join(directory, file));
      }
      return { id, directory, ...await readExample(project, directory) };
    };
    const first = await load(project);
    const second = await load(project + '-alt');
    for (const [run, other] of [[first, second], [second, first]] as const) {
      const name = plan.name + ' · ' + run.seed;
      const head = pageHead({ ...plan, title: name, path: run.id + '/' });
      const bar = `<body><nav class="ps-bar" aria-label="Procgen Studio">${back}
        <a href="../${other.id}/">Switch to seed ${Bun.escapeHTML(other.seed)}</a>
        <a href="workflow.html">Edit graph</a></nav>`;
      await writeFile(join(run.directory, 'index.html'), decorate(run.html, head, bar));
      await writeFile(join(run.directory, 'workflow.html'), graphPage(author(run.workflow), run.id,
        { name, cover: plan.cover }, run.workflow, plan.action, Boolean(worker)));
    }
  }
}

async function writeStudies(out: string, editor: string) {
  const { listing, finishes }: { listing: Listing; finishes: Finish[] } = await Bun.file(join(site, 'geometry.json')).json();
  const catalog = createGeometryCatalog(listing, finishes);
  const author = await buildGeometryEditor(editor, catalog);
  const parts = await assemblyLists();
  for (const part of parts) graphFromList(part, catalog);
  const library = linkFamilies(parts);
  const head = pageHead({ title: 'Linked assemblies', path: 'assemblies/', cover: 'covers/assemblies.png',
    description: 'Edit linked Brasswater and game part graphs. Save a single assembly or the entire library.' });
  const body = `<body class="ps-workflow"><nav class="ps-bar" aria-label="Procgen Studio">${back}
    <p>Choose an assembly to edit. Save the graph or the whole library and build it in <a href="${setup}">local Studio</a>.</p>
    <a href="../guide/#change-a-repeated-assembly">Editing guide</a></nav>
    <section class="ps-narrow"><h2>Linked assemblies</h2><p>The editor works best on a wider screen.</p>
    <button type="button" id="ps-show-editor">Show the editor anyway</button>
    <ul>${parts.map(part => `<li>${Bun.escapeHTML(part.name)}</li>`).join('')}</ul></section>`;
  await mkdir(join(out, 'assemblies'), { recursive: true });
  await writeFile(join(out, 'assemblies/index.html'), decorate(author(library), head, body));

  for (const study of [brasswater, ...studies]) {
    const { id, project, name, description, shots } = study;
    const directory = join(out, id);
    const images = project === 'geometry' ? join(root, 'projects/geometry/review') : join(site, id);
    await mkdir(directory, { recursive: true });
    for (const [file] of shots) {
      await cp(join(images, file), join(directory, file));
    }
    const graph = id + '.workflow.json';
    if (project !== 'assemblies') await cp(join(root, 'projects', project, graph), join(directory, graph));
    const cover = id + '/' + shots[0][0];
    if (project === 'geometry') {
      const file: SavedGraph = await Bun.file(join(directory, graph)).json();
      await writeFile(join(directory, 'workflow.html'), graphPage(author(file), id, { name, cover }, file, 'Compare views'));
    }
    const head = pageHead({ title: name, description, path: id + '/', cover });
    const anchor = project === 'assemblies' ? 'quay-title' : 'example-' + id;
    await writeFile(join(directory, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${head}<link rel="stylesheet" href="../style.css"></head>
<body><header class="masthead"><a href="../#${anchor}">← Procgen Studio</a><a href="../guide/">Field guide</a></header>
<main class="study">${studyContent(study)}</main></body></html>`);
  }
}

// Keep the build independent of a browser, including on pull requests.
export async function checkGallery(html: string, out: string) {
  const links = new Set<string>();
  new HTMLRewriter().on('a[href], img[src]', {
    element(element) {
      const url = new URL(element.getAttribute('href') ?? element.getAttribute('src')!, address);
      if (url.href.startsWith(address.href)) links.add(url.pathname.slice(address.pathname.length));
    },
  }).transform(html);
  for (const link of links) {
    const file = join(out, link, !link || link.endsWith('/') ? 'index.html' : '');
    if (!await Bun.file(file).exists()) throw new Error(`Missing gallery target: ${file}`);
  }
}

export async function assemble(showcase: string, out: string) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(showcase, out, { recursive: true });
  for (const file of ['style.css', 'icon.svg', 'frame.css']) await cp(join(site, file), join(out, file));
  await writeFile(join(out, 'frame.js'), new Bun.Transpiler({ loader: 'ts' }).transformSync(await readFile(join(site, 'frame.ts'), 'utf8')));
  const sizes: Record<string, string> = {};
  for (const id of Object.keys(examples) as ExampleId[]) {
    const example = exampleOf(id);
    const viewer = join(out, id, 'index.html');
    if (example.download) {
      const scene = await readFile(viewer);
      const size = { bytes: scene.length, transfer: Bun.gzipSync(scene).length };
      // The scene keeps its own file, for the download and for the page that shows its progress.
      await writeFile(join(out, id, example.download), scene);
      await writeFile(viewer, renderLoader(await readFile(join(site, 'loader.html'), 'utf8'), id, size));
      sizes[`${id}File`] = megabytes(size.bytes);
      sizes[`${id}Transfer`] = megabytes(size.transfer);
    } else await writeFile(viewer, decorateViewer(await readFile(viewer, 'utf8'), id));
    const workflow = join(out, id, 'workflow.html');
    await writeFile(workflow, decorateWorkflow(await readFile(workflow, 'utf8'), id, await Bun.file(join(out, id, 'workflow.json')).json()));
  }
  const { paths } = await openProducers({}, root, ['workflow-editor', 'workflow-runner', 'worldgen']);
  await writePlans(out, paths);
  await writeStudies(out, paths['workflow-editor']);
  await inspect(join(site, 'forest/before'), join(site, 'forest/after'), join(out, 'forest'));
  const review = join(out, 'forest/index.html');
  await writeFile(review, (await readFile(review, 'utf8')).replace('<header>', `<header>${back}<strong>Forest on → forest off</strong>`));
  await cp(join(site, 'covers'), join(out, 'covers'), { recursive: true });
  const gallery = fill(await readFile(join(site, 'index.html'), 'utf8'), { ...sizes, gallery: renderGallery() });
  await writeFile(join(out, 'index.html'), gallery);
  const guide = parseGuide(await readFile(join(root, 'docs/domain/world-building.md'), 'utf8'));
  await mkdir(join(out, 'guide'), { recursive: true });
  await writeFile(join(out, 'guide/index.html'), await renderGuide(guide));
  await checkGallery(gallery, out);
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error('Usage: bun scripts/pages.ts SHOWCASE_DIRECTORY');
  const out = join(root, 'dist/pages');
  await assemble(resolve(process.argv[2]), out);
  console.log(out);
}
