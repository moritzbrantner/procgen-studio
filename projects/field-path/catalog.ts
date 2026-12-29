// Node templates and settings for the field-path layout workflow. Pure: shared by the adapter, the browser editor and
// the host tests. The tile family, its connection rules and its pixels belong to Asset Tooling; the solver belongs to
// rust-kernels' wfc-simple-tiled. This file only describes the graph and checks what a saved document asks for.

export const pieceIds = Array.from({ length: 16 }, (_, i) => 'path.' + i.toString(2).padStart(4, '0'));
export const variants = [
  { value: 'farm-track', label: 'Farm track (64 px)' },
  { value: 'meadow-path', label: 'Meadow path (48 px)' },
];
export const limits = { size: 32, seed: Number.MAX_SAFE_INTEGER, weight: 1_000_000, attempts: 10_000, steps: 1_000_000_000 };

const tagged = kind => ({ kind: 'object', properties: { kind: { type: { kind: 'literal', value: kind } } } });
const familyPort = { id: 'tiles', label: 'Field-path tiles', type: tagged('field-path.family') };
const layoutPort = { id: 'layout', label: 'Tile layout', type: tagged('field-path.layout') };

// Defaults: mostly field, with straights, bends and tees to join them. A weight of 0 leaves a piece out.
export const defaultWeights = Object.fromEntries(pieceIds.map(id => {
  const ports = [...id.slice(5)].filter(bit => bit === '1').length;
  const straight = id === 'path.1010' || id === 'path.0101';
  return [id, [12, 1, straight ? 6 : 3, 2, 1][ports]];
}));
const layoutDefaults = {
  width: 6, height: 5, seed: 7, weights: defaultWeights, pins: [{ x: 2, y: 2, tile: 'path.1111' }],
  maxAttempts: 64, maxPropagationSteps: 1_000_000,
};

const templates = {
  family: {
    id: 'field-path.family', kind: 'field-path.family', label: 'Field-path tiles', category: 'Field path',
    data: { variant: 'farm-track' }, inputs: [], outputs: [familyPort],
    inspectorFields: [{ path: 'variant', inlinePort: { direction: 'output', id: 'tiles' }, label: 'Appearance', kind: 'select', defaultValue: 'farm-track', required: true, options: variants,
      description: "Asset Tooling's sixteen textured field-path pieces in this appearance. Their connection metadata decides which pieces may touch." }],
  },
  layout: {
    id: 'field-path.wfc', kind: 'field-path.wfc', label: 'Collapse a tile layout (WFC)', category: 'Field path',
    data: layoutDefaults, inputs: [familyPort], outputs: [layoutPort],
    inspectorFields: [
      { path: 'width', label: 'Width (tiles)', kind: 'number', defaultValue: 6, required: true, min: 1, max: limits.size },
      { path: 'height', label: 'Height (tiles)', kind: 'number', defaultValue: 5, required: true, min: 1, max: limits.size },
      { path: 'seed', inlinePort: { direction: 'output', id: 'layout' }, integer: true, label: 'Layout seed', kind: 'number', defaultValue: 7, required: true, min: 0, max: limits.seed,
        description: 'The same seed, pins and tiles always give the same layout.' },
      { path: 'weights', label: 'Tile weights', kind: 'json', defaultValue: defaultWeights, required: true,
        description: 'Relative frequency of each piece, "path.NESW" (north, east, south, west; 1 where the path crosses that edge). 0 leaves a piece out.' },
      { path: 'pins', label: 'Pinned cells', kind: 'json', defaultValue: [], required: true,
        description: 'Cells that must hold a piece: [{"x": 2, "y": 2, "tile": "path.1111"}]. x runs right and y runs down from 0. The layout is closed: a border cell never opens a path off the edge.' },
      { path: 'maxAttempts', label: 'Attempts', kind: 'number', defaultValue: 64, required: true, min: 1, max: limits.attempts, section: 'Solver budget',
        description: 'Restarts the solver may make before it gives up. Running out is reported, never treated as a layout.' },
      { path: 'maxPropagationSteps', label: 'Propagation steps', kind: 'number', defaultValue: 1_000_000, required: true, min: 1, max: limits.steps, section: 'Solver budget' },
    ],
  },
  compose: {
    id: 'field-path.compose', kind: 'field-path.compose', label: 'Compose the layout image', category: 'Field path',
    data: {}, inputs: [familyPort, layoutPort], outputs: [],
  },
};

export const nodeTemplates = Object.values(templates);
export const nodeKinds = nodeTemplates.map(template => template.kind);
export const upgradeDocument = document => document;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label} must be a whole number from ${min} to ${max}`);
  return value;
}
function only(value, keys, label) {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  const unknown = Object.keys(value).find(key => !keys.includes(key));
  if (unknown) throw new Error(`${label} has no setting called ${unknown}`);
  return value;
}

export function familySettings(data) {
  only(data, ['variant'], 'Field-path tiles');
  if (!variants.some(variant => variant.value === data.variant)) throw new Error('Choose a field-path appearance: ' + variants.map(v => v.value).join(', '));
  return { variant: data.variant };
}

/**
 * The WFC node's settings, checked: dimensions, seed, the selected pieces and their weights, pins inside the grid on
 * selected pieces (one per cell) and the solver budget. Whether pins fit the closed boundary is checked against the
 * producer's connection metadata when the adapter builds the kernel request.
 */
export function layoutSettings(data) {
  only(data, Object.keys(layoutDefaults), 'The layout');
  const width = integer(data.width, 1, limits.size, 'Width');
  const height = integer(data.height, 1, limits.size, 'Height');
  const seed = integer(data.seed, 0, limits.seed, 'Layout seed');
  if (!isRecord(data.weights)) throw new Error('Tile weights must map pieces such as path.1010 to weights');
  const weights = {};
  for (const [id, weight] of Object.entries(data.weights)) {
    if (!pieceIds.includes(id)) throw new Error(`Tile weights: ${id} is not a field-path piece (path.0000 to path.1111)`);
    weights[id] = integer(weight, 0, limits.weight, `The weight of ${id}`);
  }
  if (!Object.values(weights).some(weight => weight > 0)) throw new Error('Give at least one piece a positive weight');
  if (!Array.isArray(data.pins) || data.pins.length > width * height) throw new Error('Pinned cells must be a list of {x, y, tile}');
  const seen = new Set();
  const pins = data.pins.map((pin, index) => {
    const label = `Pin ${index + 1}`;
    only(pin, ['x', 'y', 'tile'], label);
    const x = integer(pin.x, 0, width - 1, `${label} x`), y = integer(pin.y, 0, height - 1, `${label} y`);
    if (!pieceIds.includes(pin.tile)) throw new Error(`${label}: ${JSON.stringify(pin.tile)} is not a field-path piece`);
    if (!(weights[pin.tile] > 0)) throw new Error(`${label}: ${pin.tile} has no weight, so it is not among the selected pieces`);
    if (seen.has(`${x},${y}`)) throw new Error(`${label}: cell (${x}, ${y}) is pinned twice`);
    seen.add(`${x},${y}`);
    return { x, y, tile: pin.tile };
  });
  return {
    width, height, seed, weights, pins,
    maxAttempts: integer(data.maxAttempts, 1, limits.attempts, 'Attempts'),
    maxPropagationSteps: integer(data.maxPropagationSteps, 1, limits.steps, 'Propagation steps'),
  };
}
