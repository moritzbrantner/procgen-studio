// Assemble the Pages site: bun scripts/pages.ts SHOWCASE_DIRECTORY
// The showcase holds finished runs. This adds navigation and page details around them and leaves the runs unchanged.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseGuide, renderGuide } from './guide.ts';

const root = resolve(import.meta.dir, '..');
const site = join(root, 'site');
const address = 'https://moritzbrantner.github.io/procgen-studio/';
const setup = 'https://github.com/moritzbrantner/procgen-studio#set-up';

type Example = { name: string; cover: string; description: string; hint: string; download?: string };
export const examples = {
  r077: {
    name: 'Greyhaven’s wooded hills', cover: 'covers/greyhaven.jpg', download: 'greyhaven-r077.html',
    description: 'Look around a generated village, forest and cave in 3D, or take the guided walk.',
    hint: 'Drag to look around. Scroll or pinch to zoom. “Walk from town to the cave” starts a guided walk.',
  },
  furniture: {
    name: 'Cottage furniture', cover: 'covers/furniture.jpg',
    description: 'Turn a generated bed, table and chair in 3D and download the models.',
    hint: 'Drag to turn, scroll or pinch to zoom. Bed, table and chair have models here. The other names are props the generator can also build.',
  },
  outpost: {
    name: 'Outpost longhouse', cover: 'covers/house.jpg',
    description: 'Turn a generated timber house in 3D, hide its roof and compare it with the floor plan.',
    hint: 'Drag to turn, scroll or pinch to zoom. “Hide roof” shows the rooms inside.',
  },
} satisfies Record<string, Example>;
export type ExampleId = keyof typeof examples;
const exampleOf = (id: ExampleId): Example => examples[id];
type PageNode = { label: string; x: number; y: number };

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

export function decorateWorkflow(html: string, id: ExampleId, workflow: { document: { nodes: PageNode[] } }) {
  const example = exampleOf(id);
  const steps = workflow.document.nodes.toSorted((a, b) => a.x - b.x || a.y - b.y)
    .map(node => `<li>${Bun.escapeHTML(node.label)}</li>`).join('');
  return decorate(html, pageHead({ title: `${example.name}: the graph`, path: `${id}/workflow.html`, cover: example.cover,
    description: `The steps and settings that generated ${example.name}. Edit them in the browser and save the graph as a file.` }),
  `<body class="ps-workflow"><nav class="ps-bar" aria-label="Procgen Studio">${back}<p>This graph generated “${example.name}”. You can edit it here and save it as a file. Building a new result needs <a href="${setup}">Studio on your computer</a>.</p><a href="./">See the result in 3D</a></nav>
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
  await writeFile(join(out, 'index.html'), fill(await readFile(join(site, 'index.html'), 'utf8'), sizes));
  const guide = parseGuide(await readFile(join(root, 'docs/domain/world-building.md'), 'utf8'));
  await mkdir(join(out, 'guide'), { recursive: true });
  await writeFile(join(out, 'guide/index.html'), await renderGuide(guide));
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error('Usage: bun scripts/pages.ts SHOWCASE_DIRECTORY');
  const out = join(root, 'dist/pages');
  await assemble(resolve(process.argv[2]), out);
  console.log(out);
}
