import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { source, type Source, type Shot } from './sources';

export function align(a: Source, b: Source) {
  const { lane, seed, size } = a.identity;
  if (
    typeof lane !== 'string' ||
    !lane ||
    typeof seed !== 'string' ||
    !seed ||
    !Array.isArray(size) ||
    size.length !== 2 ||
    !size.every((v) => Number.isSafeInteger(v) && v > 0 && v <= 8192) ||
    !isDeepStrictEqual(a.identity, b.identity)
  )
    throw Error('Different or invalid lane, seed or dimensions');
  function index(shots: Shot[]) {
    for (const { levels, frame } of shots) {
      if (levels != null && (!Array.isArray(levels) || levels.some((n) => !Number.isSafeInteger(n) || n < 0)))
        throw Error('Invalid LOD counts');
      if (frame != null && (!Number.isSafeInteger(frame) || frame < 0)) throw Error('Invalid frame');
    }
    const map = new Map(shots.map((s) => [s.id, s]));
    if (!map.size || map.size !== shots.length) throw Error('Empty or duplicate views');
    return map;
  }
  const first = index(a.shots),
    second = index(b.shots);
  if (first.size !== second.size) throw Error('Different view sets');
  return a.shots.map((left) => {
    const right = second.get(left.id);
    if (
      typeof left.id !== 'string' ||
      !/^[a-zA-Z0-9_-]+$/.test(left.id) ||
      !right ||
      left.camera == null ||
      !isDeepStrictEqual(left.camera, right.camera) ||
      left.frame !== right.frame
    )
      throw Error('Unmatched view or camera ' + left.id);
    return [left, right] as const;
  });
}

// Score the worst local patch as well as the entire image. A small seam can
// disappear into a full-frame percentage at 1080p.
export function compare(before: Buffer, after: Buffer, [width, height]: readonly [number, number], repeat?: Buffer) {
  function pixels(bytes: Buffer) {
    if (bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height)
      throw Error('PNG dimensions disagree with capture');
    return PNG.sync.read(bytes).data;
  }
  const output = new PNG({ width, height });
  const reference = pixels(before);
  const diff = (image: Buffer, target: PNG) =>
    pixelmatch(reference, pixels(image), target.data, width, height, {
      threshold: 0.1,
      diffMask: true,
      diffColor: [255, 64, 112],
    });
  const changed = diff(after, output);
  const noise = repeat ? new PNG({ width, height }) : undefined;
  const variation = noise && repeat ? diff(repeat, noise) : 0;
  const tile = 64;
  let peak = 0,
    focus = [0.5, 0.5];
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      let count = 0,
        background = 0;
      const x0 = Math.max(0, Math.min(x, width - tile)),
        y0 = Math.max(0, Math.min(y, height - tile));
      const w = Math.min(tile, width),
        h = Math.min(tile, height);
      for (let j = y0; j < y0 + h; j++)
        for (let i = x0; i < x0 + w; i++) {
          const alpha = (j * width + i) * 4 + 3;
          if (output.data[alpha]) count++;
          if (noise?.data[alpha]) background++;
        }
      count -= background;
      if (count > peak) {
        peak = count;
        focus = [(x0 + w / 2) / width, (y0 + h / 2) / height];
      }
    }
  }
  const fraction = changed / (width * height);
  const noiseFraction = variation / (width * height);
  const local = peak / (Math.min(tile, width) * Math.min(tile, height));
  return {
    mask: PNG.sync.write(output),
    metrics: {
      changed,
      fraction,
      noiseFraction,
      local,
      focus,
      flagged: fraction - noiseFraction >= 0.01 || local >= 0.15,
    },
  };
}

export async function inspect(from: string, to: string, out: string, repeat?: string) {
  const a = source(from),
    b = source(to);
  const pairs = align(a, b);
  const control = repeat ? source(repeat) : undefined;
  if (control && repeat) {
    align(a, control);
    if (
      !isDeepStrictEqual(a.context, control.context) ||
      [from, to].some((dir) => realpathSync(dir) === realpathSync(repeat))
    )
      throw Error('Use an independent repeat of the reference settings');
  }
  const parent = dirname(resolve(out));
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(join(parent, '.inspect-'));
  try {
    const shots = [];
    for (const [left, right] of pairs) {
      const before = readFileSync(a.file(left)),
        after = readFileSync(b.file(right));
      const sample = control && readFileSync(control.file(left));
      const { mask, metrics } = compare(before, after, a.identity.size, sample);
      const repeatHash = sample && new Bun.CryptoHasher('sha256').update(sample).digest('hex');
      const files = [before, after, mask].map((data, i) => {
        const path = left.id + '-' + i + '.png';
        writeFileSync(join(temp, path), data);
        return new Bun.CryptoHasher('sha256').update(data).digest('hex');
      });
      shots.push({ ...left, candidateLevels: right.levels, files, repeatHash, ...metrics });
    }
    if (a.movie && b.movie) {
      copyFileSync(a.movie, join(temp, 'before.mp4'));
      copyFileSync(b.movie, join(temp, 'after.mp4'));
    }
    const report = {
      version: 1,
      calibrated: Boolean(control),
      identity: a.identity,
      before: a.context,
      after: b.context,
      movie: Boolean(a.movie && b.movie),
      shots,
    };
    const data = JSON.stringify(report);
    const html = await Bun.file(join(import.meta.dir, '../../site/inspection/index.html')).text();
    if (!html.includes('"__REPORT__"')) throw Error('Missing inspection template data slot');
    writeFileSync(
      join(temp, 'index.html'),
      html.replace('"__REPORT__"', () => data.replaceAll('<', '\\u003c'))
    );
    writeFileSync(join(temp, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    renameSync(temp, out);
    return shots.filter((s) => s.flagged).length;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
