// Assemble the Pages site: bun scripts/pages.mjs SHOWCASE_DIRECTORY
// The showcase holds finished runs. This adds navigation and page details around them and leaves the runs unchanged.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseGuide, renderGuide } from './guide.mjs';

const root = resolve(import.meta.dir, '..');
const site = join(root, 'site');
const address = 'https://moritzbrantner.github.io/procgen-studio/';
const setup = 'https://github.com/moritzbrantner/procgen-studio#set-up';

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
};

const megabytes = bytes => `${Math.max(1, Math.round(bytes / 1e6))} MB`;
const fill = (template, values) => template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (values[key] === undefined) throw new Error(`No value for {{${key}}}`);
  return values[key];
});

function pageHead({ title, description, path, cover }) {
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

function decorate(html, head, body) {
  for (const [pattern, name] of [[/<title>.*?<\/title>/, 'title'], [/<\/head>/, 'head'], [/<body>/, 'body']])
    if (!pattern.test(html)) throw new Error(`The showcase page has no ${name}.`);
  // The frame's stylesheet comes last so that it can make room for the bar.
  return html.replace(/<title>.*?<\/title>/, () => head).replace('</head>', () => frame + '</head>').replace('<body>', () => body);
}

export function decorateViewer(html, id) {
  const example = examples[id];
  return decorate(html, pageHead({ ...example, title: `${example.name} in 3D`, path: `${id}/` }),
    `<body class="ps-${id}"><nav class="ps-bar" aria-label="Procgen Studio">${back}<p>${example.hint}</p><a href="workflow.html">See its graph</a></nav>`);
}

export function decorateWorkflow(html, id, workflow) {
  const example = examples[id];
  const steps = workflow.document.nodes.toSorted((a, b) => a.x - b.x || a.y - b.y)
    .map(node => `<li>${Bun.escapeHTML(node.label)}</li>`).join('');
  return decorate(html, pageHead({ title: `${example.name}: the graph`, path: `${id}/workflow.html`, cover: example.cover,
    description: `The steps and settings that generated ${example.name}. Edit them in the browser and save the graph as a file.` }),
  `<body class="ps-workflow"><nav class="ps-bar" aria-label="Procgen Studio">${back}<p>This graph generated “${example.name}”. You can edit it here and save it as a file. Building a new result needs <a href="${setup}">Studio on your computer</a>.</p><a href="./">See the result in 3D</a></nav>
<section class="ps-narrow"><h2>The graph editor needs a wider screen</h2><p>Open this page on a computer to change settings and save the graph. It has these steps:</p><ul>${steps}</ul><button type="button" id="ps-show-editor">Show the editor anyway</button></section>`);
}

export function renderLoader(template, id, { bytes, transfer }) {
  const example = examples[id];
  const head = pageHead({ ...example, title: `${example.name} in 3D`, path: `${id}/` });
  // The scene's own panel already links to the graph.
  const body = `<body class="ps-${id}"><nav class="ps-bar" aria-label="Procgen Studio">${back}</nav>`;
  return fill(template, {
    head, sceneFrame: JSON.stringify({ head: head + frame, body }).replaceAll('<', '\\u003c'), cover: example.cover, name: example.name, hint: example.hint,
    size: megabytes(transfer), bytes, file: example.download,
  });
}

export async function assemble(showcase, out) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(showcase, out, { recursive: true });
  for (const file of ['style.css', 'icon.svg', 'frame.css', 'frame.js']) await cp(join(site, file), join(out, file));
  const sizes = {};
  for (const [id, example] of Object.entries(examples)) {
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
  if (!process.argv[2]) throw new Error('Usage: bun scripts/pages.mjs SHOWCASE_DIRECTORY');
  const out = join(root, 'dist/pages');
  await assemble(resolve(process.argv[2]), out);
  console.log(out);
}
