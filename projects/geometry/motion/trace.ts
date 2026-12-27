// Inputs are in metres, seconds and degrees from +Z. Equal timestamps keep insertion order.
export type Point = { x: number; z: number };
export type Action = keyof typeof clips;
export type Cue = Point & { at: number; action: Action; speed: number; facing: number | null };
export type Take = { origin: Point; cues: Cue[]; duration: number };
export const clips = { walk: 'Walk_Loop', guard: 'Sword_Idle', stop: 'Idle_Loop', land:'Jump_Land' };
export const frame = 1 / 60;
export const maxSeconds = 30;

type Segment = Cue & { from: Point; yaw: number; arrival: number };
type Change = { action: Action; at: number };
export type Trace = { segments: Segment[]; changes: Change[] };

function segment(from: Point, yaw: number, cue: Cue): Segment {
  const dx = cue.x - from.x, dz = cue.z - from.z;
  const walking = cue.action === 'walk' && Math.hypot(dx, dz) > 1e-6;
  if (cue.facing !== null) {
    yaw = cue.facing * Math.PI / 180;
  } else if (walking) {
    yaw = Math.atan2(dx, dz);
  }
  return {
    ...cue, from, yaw,
    arrival: walking ? cue.at + Math.hypot(dx, dz) / cue.speed : cue.at,
  };
}

function location(s: Segment, t: number) {
  const fraction = s.arrival > s.at ? Math.min(1, (t - s.at) / (s.arrival - s.at)) : 0;
  return { x: s.from.x + (s.x - s.from.x) * fraction, z: s.from.z + (s.z - s.from.z) * fraction };
}

// Derive arrival and clip boundaries once, independently of the display schedule.
export function compile(take: Take): Trace {
  const initial = segment(take.origin, 0, { ...take.origin, at: 0, action: 'stop', speed: 1, facing: null });
  const segments = [initial];
  const changes: Change[] = [{ action: 'stop', at: 0 }];
  function change(action: Action, at: number) {
    if (changes.at(-1)!.action !== action) {
      changes.push({ action, at });
    }
  }
  let previous = initial;
  for (const cue of take.cues) {
    if (cue.at < previous.at || !Number.isFinite(cue.at) || !(cue.speed > 0) || !Number.isFinite(cue.speed)
      || !Number.isFinite(cue.x) || !Number.isFinite(cue.z) || !(cue.facing === null || Number.isFinite(cue.facing))) {
      throw new Error('Invalid motion input');
    }
    if (previous.action === 'walk' && previous.arrival < cue.at) {
      change('stop', previous.arrival);
    }
    const next = segment(location(previous, cue.at), previous.yaw, cue);
    segments.push(next);
    change(next.action === 'walk' && next.arrival === next.at ? 'stop' : next.action, next.at);
    previous = next;
  }
  if (previous.action === 'walk') {
    change('stop', previous.arrival);
  }
  return { segments, changes };
}

export function pose(trace: Trace, time: number) {
  let index = trace.segments.length - 1;
  while (index > 0 && trace.segments[index]!.at > time) {
    index--;
  }
  const cue = trace.segments[index]!;
  return { ...location(cue, time), cue, yaw: cue.yaw, index };
}

// Compose remaining contributions backwards so interrupting a fade preserves the outgoing mix.
export function layers(trace: Trace, time: number, fade: number, guardFade = fade, entry = 0) {
  const result = [];
  let remaining = 1;
  for (let i = trace.changes.length - 1; i >= 0 && remaining > 0; i--) {
    const { action, at } = trace.changes[i]!;
    if (at > time) {
      continue;
    }
    const span = action==='guard' ? guardFade : fade;
    const next = trace.changes[i+1];
    let age = time-at;
    if (action==='guard' && next && next.at<at+entry && time>=next.at) {
      // Preserve the entry velocity at release, then reduce it to zero
      // before the fade ends. Never reach the guard pose after cancellation.
      const window = Math.min(.08,fade,next.at-at,2*(at+entry-next.at));
      const u = window>0 ? Math.min(1,(time-next.at)/window) : 0;
      age = next.at-at + window*(1-(1-u)**3)/3;
    }
    const weight = i && span ? Math.min(1, age / span) : 1;
    if (weight > 0) {
      result.push({ action, age, weight: remaining * weight });
    }
    remaining *= 1 - weight;
  }
  return result.reverse();
}

export function guardDelay(trace: Trace, duration: number, fade: number) {
  const i = trace.changes.findIndex(change => change.action === 'guard');
  if (i < 0) {
    return undefined;
  }
  const change = trace.changes[i]!;
  const end = Math.min(duration, trace.changes[i + 1]?.at ?? Infinity);
  return change.at + fade <= end ? fade : undefined;
}

export function example(speed: number): Take {
  return {
    origin: { x: 0, z: 0 }, duration: 3,
    cues: [
      { at: 0, action: 'walk', speed, x: 0, z: 1.8, facing: null },
      { at: .65, action: 'walk', speed, x: .85, z: 1.8, facing: null },
      { at: 1.25, action: 'guard', speed, x: .85, z: 1.8, facing: null },
      { at: 2.25, action: 'stop', speed, x: .85, z: 1.8, facing: null },
    ],
  };
}

export type Route = { name: string; path: [number, number, number][]; scene: string };
export function entrance(route: Route, speed: number): Take {
  const [[x,,z], ...rest] = route.path as [[number, number, number], ...[number, number, number][]];
  const origin = { x, z };
  const cues: Cue[] = [];
  let from = origin, at = 0;
  for (const [x,,z] of rest) {
    cues.push({ x, z, speed, at, facing: null, action: 'walk' });
    at += Math.hypot(x - from.x, z - from.z) / speed;
    from = { x, z };
  }
  cues.push({ ...from, at, speed, facing: null, action: 'stop' });
  return { origin, cues, duration: at + .8 };
}

// Import only the input data. Never replay a file's measured poses as animation.
export function readTake(json: string, scene: string): Take {
  const saved = JSON.parse(json);
  if (saved?.source !== 'Workshop preview' || saved.units !== 'm' || saved.scene !== scene) {
    throw new Error('Choose the matching ground before opening this Workshop take.');
  }
  const take = saved.take;
  const coordinate = (n: unknown) => typeof n === 'number' && Math.abs(n) <= 50;
  if (!Number.isFinite(take?.duration) || take.duration <= 0 || take.duration > maxSeconds ||
      !coordinate(take.origin?.x) || !coordinate(take.origin?.z) ||
      !Array.isArray(take.cues) || take.cues.length > 512) {
    throw new Error('Invalid take length or origin');
  }
  const { x, z } = take.origin;
  const cues = take.cues.map((cue: Cue) => {
    const { at, action, x, z, speed, facing } = cue;
    if (!Object.hasOwn(clips,action) || typeof action !== 'string' || !coordinate(x) || !coordinate(z) ||
        at > take.duration || speed < .05 || speed > 8 || (facing !== null && Math.abs(facing)>360)) {
      throw new Error('Invalid take input');
    }
    return { at, action, x, z, speed, facing };
  });
  const result = { duration: take.duration, origin: { x, z }, cues };
  compile(result);
  return result;
}
