import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { inspect } from '../src/inspection/compare';
import { quality } from '../scripts/quality';

async function fixture(run: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'quality-'));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('reads the searchable priorities without an extra issue store', async () => {
  const text = await quality([]);
  expect(text).toContain('# Product quality backlog');
  expect(text).toContain('https://github.com/moritzbrantner/worldgen/issues/');
});

test('exports only review decisions tied to the same cameras and image bytes', () =>
  fixture(async (dir) => {
    const identity = { lane: 'asset', seed: 'birch', size: [8, 8] };
    const shots = [
      { id: 'trunk', camera: [0, 1] },
      { id: 'hull', camera: [2, 3] },
    ];
    await Bun.write(join(dir, 'inspection.json'), JSON.stringify({ identity, shots }));
    for (const s of shots)
      await Bun.write(join(dir, s.id + '.png'), PNG.sync.write(new PNG({ width: 8, height: 8 })));
    const out = join(dir, 'report');
    await inspect(dir, dir, out);
    const report = await Bun.file(join(out, 'report.json')).json();
    const views = report.shots.map(
      ({ id, camera, files }: { id: string; camera: number[]; files: string[] }) => ({ id, camera, files })
    );
    const notes = {
      trunk: { status: 'issue', note: 'Root gap' },
      hull: { status: 'ok', note: 'Valid proxy' },
    };
    const file = join(out, 'review.json');
    const save = () => Bun.write(file, JSON.stringify({ identity, views, notes }));
    await save();
    const evidence = await quality([file]);
    expect(evidence).toContain('Root gap');
    expect(evidence).not.toContain('Valid proxy');
    views[0].camera[0] = 33;
    await save();
    await expect(quality([file])).rejects.toThrow('disagree');
    views[0].camera[0] = 0;
    await save();
    await Bun.write(join(out, 'trunk-1.png'), 'replacement');
    await expect(quality([file])).rejects.toThrow('Image changed');
  }));

test('distinguishes coverage leads, budget warnings and complete clean runs', () =>
  fixture(async (dir) => {
    const file = join(dir, 'summary.json');
    const inputs = {
      plan: { rounds: 2, cases: { flight: {} } },
      gpu: 'GPU',
      budget: { fps: 60 },
      sources: { worldgen: { commit: 'abc', dirty: false } },
    };
    const flight = { samples: { cpuP95Ms: [5, 6], missingFrames: [0, 0] }, warnings: [] as string[] };
    const save = () => Bun.write(file, JSON.stringify({ inputs, results: { flight } }));
    await save();
    expect(await quality([file])).toContain('No reported warnings');
    flight.samples.missingFrames[1] = 7;
    await save();
    expect(await quality([file])).toContain('missingFrames 0 / 7');
    flight.warnings.push('over frame budget');
    await save();
    expect(await quality([file])).toContain('over frame budget');
    flight.samples.cpuP95Ms.pop();
    await save();
    await expect(quality([file])).rejects.toThrow('Incomplete samples');
  }));
