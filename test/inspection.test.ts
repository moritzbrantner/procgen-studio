import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { align, compare, inspect } from '../src/inspection/compare';
import { source, type Shot, type Source } from '../src/inspection/sources';

const identity: Source['identity'] = { lane: 'asset', seed: 'oak', size: [1024, 512] };
const shots = [
  { id: 'trunk', camera: [0, 3] },
  { id: 'crown', camera: [2, 5] },
];
const a: Source = { identity, shots, context: {}, file: (s) => s.id };

function image(patch?: number) {
  const png = new PNG({ width: 1024, height: 512 });
  png.data.fill(255);
  if (patch !== undefined)
    for (let y = 0; y < 40; y++)
      for (let x = patch; x < patch + 40; x++) {
        const offset = 4 * (y * 1024 + x);
        png.data.fill(0, offset, offset + 3);
      }
  return PNG.sync.write(png);
}

test('aligns by stable id and rejects missing, duplicate, unsafe and moved cameras', () => {
  expect(align(a, { ...a, shots: [...shots].reverse() })[0]![1].id).toBe('trunk');
  for (const other of [[], [shots[1]], [shots[0], shots[0]], [shots[0], { id: 'crown', camera: [9, 7] }]])
    expect(() => align(a, { ...a, shots: other as Shot[] })).toThrow();
  const bad = { ...a, shots: [{ id: '../bad', camera: 1 }] };
  expect(() => align(bad, bad)).toThrow();
  for (const change of [{ seed: 'ash' }, { size: [512, 512] as [number, number] }, { lane: 'webgpu' }])
    expect(() => align(a, { ...a, identity: { ...identity, ...change } })).toThrow();
});

test('flags a small defect even when total change is below one percent', () => {
  const result = compare(image(), image(128), identity.size).metrics;
  expect(result.flagged).toBe(true);
  expect(result.fraction).toBeLessThan(0.01);
  expect(result.focus).toEqual([160 / 1024, 32 / 512]);
  expect(() => compare(image(), image(), [12, 12])).toThrow();
});

test('subtracts ordinary variation locally without hiding a new defect elsewhere', () => {
  expect(compare(image(), image(), identity.size).metrics.changed).toBe(0);
  expect(compare(image(), image(0), identity.size, image(0)).metrics.flagged).toBe(false);
  expect(compare(image(), image(128), identity.size, image(0)).metrics.flagged).toBe(true);
});

test('publishes a portable pair and leaves no partial output after a missing image', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inspection-'));
  try {
    const out = join(dir, 'report');
    writeFileSync(
      join(dir, 'inspection.json'),
      JSON.stringify({ identity, shots, context: '</script><script>bad()' })
    );
    writeFileSync(join(dir, 'trunk.png'), image());
    await expect(inspect(dir, dir, out)).rejects.toThrow();
    expect(existsSync(out)).toBe(false);
    writeFileSync(join(dir, 'crown.png'), image());
    await expect(inspect(dir, dir, out, dir)).rejects.toThrow();
    expect(await inspect(dir, dir, out)).toBe(0);
    expect(await Bun.file(join(out, 'index.html')).text()).not.toContain('</script><script>bad()');
    expect((await Bun.file(join(out, 'report.json')).json()).shots[0].files).toHaveLength(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('timed-only and failed renderer reports cannot serve as visual evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inspection-'));
  try {
    for (const entry of [
      { source: 'riverWorld', seed: 'green hills', run: 'timed' },
      { seed: 'green hills', backend: 'webgpu', lane: { backend: 'webgpu', gpuErrors: 1 } },
    ]) {
      writeFileSync(join(dir, 'report.json'), JSON.stringify(entry));
      expect(() => source(dir)).toThrow();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('native comparison includes the full half-second sequence and verifies poses', () => {
  const dir = mkdtempSync(join(tmpdir(), 'native-route-'));
  try {
    const views = ['water', 'grass', 'rock', 'house', 'landscape'].map((name) => ({
      name,
      pose: { position: [1, 2, 3], yaw: 0, pitch: 0 },
      frames: 120,
    }));
    const save = () =>
      writeFileSync(
        join(dir, 'report.json'),
        JSON.stringify({
          source: 'riverWorld',
          seed: 'green hills',
          resolution: [1920, 1080],
          routeFrames: 1800,
          routeFps: 60,
          run: 'capture',
          scene: {},
          meadow: {},
          forest: {},
          acceptance: { framesPerView: 120, views },
        })
      );
    save();
    const reference = source(dir);
    expect(reference.shots.length).toBe(69);
    expect(reference.file(reference.shots.at(-1)!)).toBe(join(dir, 'frames/1770.png'));
    views[0]!.pose.pitch = 0.1;
    save();
    expect(() => align(reference, source(dir))).toThrow('camera water');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('browser comparisons require matching animation clocks but accept archived pairs', () => {
  const root = mkdtempSync(join(tmpdir(), 'river-clock-'));
  try {
    const dir = join(root, '1/webgpu/webgpu');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, 'inputs.json'), JSON.stringify({ plan: { view: '0,1,2,3' }, sources: {} }));
    writeFileSync(join(dir, '../command.json'), JSON.stringify(['--view=0,1,2,3']));
    const load = (sceneSeconds?: number, house?: number[]) => {
      const stills = [
        'low',
        'downstream',
        'rise',
        'overview',
        'water',
        'grass',
        'rock',
        'house',
        'landscape',
        'view',
      ].map((name) => ({
        name,
        frame: null,
        sceneSeconds,
        cameraPose: name === 'house' ? house : undefined,
        measure: { grassRoots: { count: 12, fnv1a64: '1234567890abcdef' } },
      }));
      writeFileSync(
        join(dir, 'report.json'),
        JSON.stringify({
          stills,
          backend: 'webgpu',
          lane: { backend: 'webgpu', scene: {} },
          seed: 'test',
          pageErrors: [],
          frames: 1800,
          pixelRatio: 1,
          viewport: [1920, 1080],
        })
      );
      return source(dir);
    };
    const pinned = load(30);
    expect(align(pinned, load(30))).toHaveLength(10);
    expect(pinned.context).toMatchObject({ grassRoots: { rock: { count: 12 } } });
    expect(() => align(pinned, load(31))).toThrow('camera');
    expect(() => align(pinned, load())).toThrow('camera');
    expect(align(load(), load())).toHaveLength(10);
    const clear = load(30, [68, 6, 79, -1.92, 0.02]);
    expect(() => align(pinned, clear)).toThrow('camera house');
    expect(() => align(clear, load(30, [70, 4, 50, 1.97, 0.13]))).toThrow('camera house');
    expect(align(clear, load(30, [68, 6, 79, -1.92, 0.02]))).toHaveLength(10);
    expect(() => load(30, [1, 2])).toThrow('camera');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
