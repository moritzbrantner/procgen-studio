import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { matches } from '../site/guide/search.mjs';

const root = resolve(import.meta.dir, '..');
const source = join(root, 'site/guide');
const github = 'https://github.com/moritzbrantner/';

export function parseGuide(markdown) {
  const [intro, ...entries] = markdown.trim().split(/^## /m);
  const ids = new Set();
  const topics = entries.map(entry => {
    const [title, ...lines] = entry.split('\n');
    const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    const body = lines.join('\n').trim();
    const paths = Array.from(body.matchAll(/\]\(([^)]+)\)/g), ([, url]) => url)
      .filter(url => url.startsWith(github) && !/^[^/]+\/issues\/\d+$/.test(url.slice(github.length)))
      .map(url => url.slice(github.length).replace('/blob/main/', '/'));
    if (!id || ids.has(id)) throw new Error(`Invalid or duplicate guide heading: ${title}`);
    if (!body.includes('**Check**') || !paths.length) throw new Error(`Missing check or source: ${title}`);
    ids.add(id);
    return { title, id, body, paths };
  });
  if (!topics.length) throw new Error('Empty guide');
  return { intro, topics };
}

export function checkPaths(topics, workspace) {
  const paths = new Set(topics.flatMap(topic => topic.paths));
  const missing = [...paths].filter(path => !existsSync(join(workspace, path.split('#', 1)[0])));
  if (missing.length) throw new Error(`Missing guide sources:\n${missing.join('\n')}`);
  return paths.size;
}

export async function renderGuide({ intro, topics }) {
  const template = await Bun.file(join(source, 'template.html')).text();
  const search = await Bun.file(join(source, 'search.mjs')).text();
  const content = topics.map(({ id, title, body, paths }) => `
    <details id="${id}" data-paths="${Bun.escapeHTML(paths.join(' '))}">
      <summary>${Bun.escapeHTML(title)}</summary>
      <article>${Bun.markdown.html(body)}<a class="permalink" href="#${id}">Link to this topic</a></article>
    </details>`).join('');
  return template.replace('<!-- intro -->', () => Bun.markdown.html(intro))
    .replace('<!-- topics -->', () => content).replace('/* search */', () => search);
}

if (import.meta.main) {
  const guide = parseGuide(await Bun.file(join(root, 'docs/domain/world-building.md')).text());
  const query = process.argv.slice(2).join(' ');
  if (query === '--build') {
    const out = join(root, 'dist/pages/guide/index.html');
    await Bun.write(out, await renderGuide(guide));
    console.log(out);
  } else if (query === '--check') {
    console.log(`${checkPaths(guide.topics, resolve(root, '..'))} sources found`);
  } else {
    const results = guide.topics.filter(t => matches([t.title, t.body, ...t.paths].join(' '), query));
    for (const t of results) console.log(query ? `## ${t.title}\n\n${t.body}\n` : t.title);
    if (!results.length) {
      console.error('No topic matched. Run bun run guide to list topics.');
      process.exitCode = 1;
    }
  }
}
