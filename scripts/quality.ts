import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from 'node:path';
import { parseGuide } from './guide.ts';

type View = { id: string; camera: unknown; files: string[] };
type Review = {
  identity: { lane: string; seed: string; size: number[] };
  notes: Record<string, { status: string; note: string }>;
  views: View[];
};
type Summary = {
  inputs: {
    sources: { worldgen: { commit: string; dirty: boolean } };
    gpu: string;
    plan: { rounds: number; cases: Record<string, unknown> };
    budget: { fps: number };
  };
  results: Record<string, { warnings: string[]; samples: Record<string, number[]> }>;
};

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}

async function reviewed(dir: string, review: Review) {
  const report = await Bun.file(join(dir, 'report.json')).json();
  const views = report.shots.map(({ id, camera, files }: View) => ({ id, camera, files }));
  check(
    report.version === 1 &&
      isDeepStrictEqual(review.identity, report.identity) &&
      isDeepStrictEqual(review.views, views),
    'Export and report disagree'
  );
  const { lane, seed, size } = review.identity;
  const lines = [`## Inspection · ${lane} · ${seed} · ${size.join(' × ')}`];
  check(review.notes && typeof review.notes === 'object' && !Array.isArray(review.notes), 'Invalid notes');
  const ids = new Set(review.views.map((v) => v.id));
  check(
    ids.size && ids.size === views.length && Object.keys(review.notes).every((id) => ids.has(id)),
    'Unknown or duplicate view'
  );
  for (const { id, camera, files } of review.views) {
    if (!Object.hasOwn(review.notes, id)) continue;
    const decision = review.notes[id];
    if (!decision) continue;
    const { status, note } = decision;
    check(['issue', 'ok', 'todo'].includes(status) && typeof note === 'string', 'Invalid decision');
    if (status !== 'issue') continue;
    check(/^[A-Za-z0-9_-]+$/.test(id) && files.length === 3, 'Invalid view');
    for (const [i, hash] of files.entries()) {
      const file = join(dir, id + '-' + i + '.png');
      const digest = new Bun.CryptoHasher('sha256').update(await Bun.file(file).arrayBuffer()).digest('hex');
      check(digest === hash, 'Image changed since inspection: ' + file);
    }
    lines.push(
      `### ${id}`,
      note.trim() || 'Describe the observed problem before filing.',
      'Camera ' + JSON.stringify(camera),
      'Reference and candidate SHA-256 ' + files.slice(0, 2).join(' → ')
    );
  }
  if (lines.length === 1) lines.push('No views marked Issue.');
  else {
    const revisions = [report.before, report.after].map((context) => context?.revision);
    lines.push(
      revisions.every((r) => r?.commit)
        ? 'Capture revisions ' + revisions.map((r) => r.commit + (r.dirty ? ' (dirty)' : '')).join(' → ')
        : 'Record capture revisions and settings from the source runs before filing.'
    );
  }
  return lines.join('\n\n');
}

function measured({ inputs, results }: Summary) {
  const { plan, gpu, sources, budget } = inputs;
  const { commit, dirty } = sources.worldgen;
  check(
    commit &&
      gpu &&
      budget.fps > 0 &&
      Number.isInteger(plan.rounds) &&
      plan.rounds > 0 &&
      Object.keys(results).length > 0 &&
      isDeepStrictEqual(Object.keys(plan.cases).sort(), Object.keys(results).sort()),
    'Incomplete benchmark'
  );
  const lines = [`## Benchmark · ${commit}${dirty ? ' (dirty)' : ''} · ${gpu} · ${budget.fps} Hz`];
  for (const [name, { samples, warnings }] of Object.entries(results)) {
    check(Array.isArray(warnings) && Array.isArray(samples.cpuP95Ms), 'Missing benchmark evidence');
    for (const values of Object.values(samples))
      check(
        Array.isArray(values) &&
          values.length === plan.rounds &&
          values.every((v) => Number.isFinite(v) && v >= 0),
        'Incomplete samples for ' + name
      );
    const reasons = [...warnings];
    if (samples.missingFrames?.some((n) => n > 0)) reasons.push('Check coverage during streaming');
    if (!reasons.length) continue;
    const metrics = ['cpuP95Ms', 'gpuP95Ms', 'intervalP95Ms', 'missingFrames']
      .flatMap((k) => (samples[k] ? ['- ' + k + ' ' + samples[k].join(' / ')] : []));
    lines.push(['### ' + name, ...reasons.map((reason) => '- ' + reason), ...metrics].join('\n'));
  }
  if (lines.length === 1) lines.push('No reported warnings or missing frames.');
  return lines.join('\n\n');
}

export async function quality(inputs: string[]) {
  if (!inputs.length) {
    const guide = parseGuide(
      await Bun.file(join(import.meta.dir, '../docs/domain/world-building.md')).text()
    );
    const topic = guide.topics.find((t: { id: string }) => t.id === 'product-quality-backlog');
    check(topic, 'Missing backlog topic');
    return '# ' + topic.title + '\n\n' + topic.body;
  }
  const sections = [];
  for (const file of inputs) {
    const data = await Bun.file(file).json();
    if (data?.views && data.notes) sections.push(await reviewed(dirname(file), data));
    else if (data?.inputs && data.results) sections.push(measured(data));
    else throw Error('Expected review export or benchmark summary: ' + file);
  }
  return sections.join('\n\n');
}

if (import.meta.main) {
  try {
    console.log(await quality(Bun.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
