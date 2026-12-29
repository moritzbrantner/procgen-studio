import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Shot = { id: string; camera: unknown; levels?: number[]; frame?: number };
export type Source = {
  identity: { lane: string; seed: string; size: [width: number, height: number] };
  context: unknown;
  shots: Shot[];
  file: (shot: Shot) => string;
  movie?: string;
};

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const flight = ['low', 'downstream', 'rise', 'overview'];
const close = ['water', 'grass', 'rock', 'house', 'landscape'];

export function source(root: string): Source {
  const manifest = join(root, 'inspection.json');
  if (existsSync(manifest)) {
    const { identity, context, shots } = json(manifest);
    return { identity, context, shots, file: (shot) => join(root, shot.id + '.png') };
  }
  const r = json(join(root, 'report.json'));
  if (!r.seed) throw Error('Missing world seed');
  if (r.source === 'riverWorld') {
    if (r.run !== 'capture' || r.routeFrames !== 1800 || r.routeFps !== 60)
      throw Error('Expected the complete native river capture');
    const views = r.acceptance.views;
    const shots: Shot[] = flight.map((id) => ({ id, camera: id }));
    for (const view of views) {
      if (
        !Array.isArray(view.pose?.position) ||
        view.pose.position.length !== 3 ||
        ![...view.pose.position, view.pose.yaw, view.pose.pitch].every(Number.isFinite) ||
        view.frames !== 120 ||
        view.frames !== r.acceptance.framesPerView
      )
        throw Error('Incomplete view ' + view.name);
      shots.push({ id: view.name, camera: view.pose, levels: r.forest.views?.[view.name]?.levels });
    }
    for (let frame = 0; frame < r.routeFrames; frame += 30)
      shots.push({ id: 'flight-' + frame, frame, camera: frame });
    requireViews(shots);
    return {
      identity: { lane: 'native', seed: r.seed, size: r.resolution },
      context: {
        device: r.adapter,
        quality: r.scene.quality,
        light: r.scene.light,
        hour: r.scene.hour,
        grass: r.meadow.source,
        forest: r.forest.source,
        aa: r.scene.antiAliasing,
      },
      shots,
      movie: join(root, 'route.mp4'),
      file: (shot) =>
        shot.frame === undefined
          ? join(root, 'stills', shot.id + '.png')
          : join(root, 'frames', String(shot.frame).padStart(4, '0') + '.png'),
    };
  }
  const lane = r.backend;
  if (
    !['webgl2', 'webgpu'].includes(lane) ||
    r.lane.backend !== lane ||
    r.lane.failed ||
    r.lane.lost ||
    r.lane.gpuErrors ||
    r.pageErrors.length ||
    r.frames !== 1800 ||
    r.pixelRatio !== 1
  )
    throw Error('Invalid browser flight or renderer error');
  const args = json(join(root, '../command.json'));
  const inputs = json(join(root, '../../../inputs.json'));
  const view = args.find((s: string) => s.startsWith('--view='))?.slice(7);
  const roots: Record<string, { count: number; fnv1a64: string }> = {};
  const shots = r.stills.map(
    (s: {
      name: string;
      frame: number | null;
      sceneSeconds?: number;
      cameraPose?: number[];
      forest?: { levels?: number[] };
      measure?: { grassRoots?: { count: number; fnv1a64: string } };
    }) => {
      if (
        s.cameraPose !== undefined &&
        (!Array.isArray(s.cameraPose) || s.cameraPose.length !== 5 || !s.cameraPose.every(Number.isFinite))
      )
        throw Error('Invalid camera pose for ' + s.name);
      const pose = s.cameraPose ?? (s.name === 'view' ? view : (s.frame ?? s.name));
      if (s.sceneSeconds !== undefined && (!Number.isFinite(s.sceneSeconds) || s.sceneSeconds < 0))
        throw Error('Invalid capture time for ' + s.name);
      if (s.measure?.grassRoots) roots[s.name] = s.measure.grassRoots;
      // Keep archived pairs comparable, but never mix wall-clock captures with pinned stills.
      return {
        id: s.name,
        camera: s.sceneSeconds === undefined ? pose : { pose, sceneSeconds: s.sceneSeconds },
        levels: s.forest?.levels,
      };
    }
  );
  requireViews(shots);
  if (!view || view !== inputs.plan.view || !shots.some((s: Shot) => s.id === 'view'))
    throw Error('Missing or inconsistent browser review pose');
  return {
    identity: { lane, seed: r.seed, size: r.viewport },
    context: {
      browser: r.browserVersion,
      grassRoots: roots,
      gpu: inputs.gpu,
      revision: inputs.sources.worldgen,
      kits: inputs.kits,
      light: r.lane.light,
      quality: r.lane.scene.quality,
    },
    shots,
    file: (shot) => join(root, shot.id + '.png'),
  };
}

function requireViews(shots: Shot[]) {
  for (const name of [...flight, ...close])
    if (!shots.some((s) => s.id === name)) throw Error('Missing view ' + name);
}
