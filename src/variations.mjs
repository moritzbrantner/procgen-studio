// Expand a saved workflow into variations over node settings. Pure and shared by
// the CLI, the local server and the browser editor.

export const maxVariations = 16;

const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const rangePattern = /^\s*([^.:\s][^:]*?)\s*\.\.\s*([^:]+?)\s*(?::\s*(.+?))?\s*$/;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readPath(data, path) {
  let value = data;
  for (const part of path.split('.')) {
    if (!isRecord(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

function writePath(data, path, value) {
  const parts = path.split('.');
  let target = data;
  for (const part of parts.slice(0, -1)) {
    if (!isRecord(target[part])) target[part] = {};
    target = target[part];
  }
  target[parts.at(-1)] = value;
}

function number(token, label) {
  if (!numberPattern.test(token)) throw new Error(`${label}: ${JSON.stringify(token)} is not a number`);
  const value = Number(token);
  if (!Number.isFinite(value)) throw new Error(`${label}: ${JSON.stringify(token)} is not a finite number`);
  return value;
}

/** Return the node and data path addressed by `nodeId.path`, preferring the longest matching node ID. */
export function resolveTarget(document, key) {
  if (typeof key !== 'string' || !key.trim()) throw new Error('Name a node setting such as terrain.worksSeed');
  const node = [...document.nodes]
    .sort((a, b) => b.id.length - a.id.length)
    .find(candidate => key.startsWith(candidate.id + '.') && key.length > candidate.id.length + 1);
  if (!node) throw new Error(`${key}: no node in this workflow has that ID`);
  const path = key.slice(node.id.length + 1);
  if (path.split('.').some(part => !part || part === '__proto__' || part === 'constructor' || part === 'prototype')) {
    throw new Error(`${key}: invalid setting path`);
  }
  const label = `${node.label ?? node.id} → ${path}`;
  const current = readPath(node.data ?? {}, path);
  const port = (node.inputs ?? []).some(input => input.id === path);
  if (current === undefined && !port) throw new Error(`${label}: the node has no setting called ${path}`);
  if (isRecord(current) || Array.isArray(current)) throw new Error(`${label}: only single values can vary`);
  const edge = document.edges.find(item => item.targetNodeId === node.id && item.targetPortId === path);
  if (edge) {
    const source = document.nodes.find(item => item.id === edge.sourceNodeId);
    throw new Error(`${label} is connected from ${source?.label ?? edge.sourceNodeId}. Vary that node's setting instead.`);
  }
  return { node, path, label, current };
}

/** Parse a comma-separated list or an inclusive numeric range `start..end[:step]`. */
export function parseValues(text, current, label = 'Values') {
  if (typeof text !== 'string' || !text.trim()) throw new Error(`${label}: give at least one value`);
  const numeric = typeof current === 'number';
  const range = (numeric || current === undefined) && !text.includes(',') ? rangePattern.exec(text) : null;
  let values;
  if (range) {
    const [, start, end, step = '1'] = range;
    const [a, b, size] = [number(start, label), number(end, label), number(step, label)];
    if (size <= 0) throw new Error(`${label}: the range step must be positive`);
    if (b < a) throw new Error(`${label}: the range must not run backwards`);
    const count = Math.floor((b - a) / size + 1e-9) + 1;
    if (count > maxVariations) throw new Error(`${label}: the range gives ${count} values; the limit is ${maxVariations}`);
    // Round away floating-point drift such as 0.30000000000000004.
    values = Array.from({ length: count }, (_, i) => Number((a + i * size).toPrecision(12)));
  } else {
    values = text.split(',').map(token => token.trim());
    if (values.some(token => !token)) throw new Error(`${label}: remove the empty value`);
    if (numeric || (current === undefined && values.every(token => numberPattern.test(token)))) {
      values = values.map(token => number(token, label));
    } else if (typeof current === 'boolean' || (current === undefined && values.every(token => /^(true|false)$/i.test(token)))) {
      values = values.map(token => {
        if (!/^(true|false)$/i.test(token)) throw new Error(`${label}: use true or false`);
        return token.toLowerCase() === 'true';
      });
    } else if (current !== undefined && current !== null && typeof current !== 'string') {
      throw new Error(`${label}: this setting cannot vary`);
    }
  }
  if (new Set(values.map(value => JSON.stringify(value))).size !== values.length) {
    throw new Error(`${label}: each value must appear once`);
  }
  return values;
}

/** Split a CLI `--vary node.path=values` argument. */
export function parseAxisArgument(argument) {
  const split = argument.indexOf('=');
  if (split < 1) throw new Error(`--vary ${argument}: expected node.setting=values`);
  return { key: argument.slice(0, split).trim(), values: argument.slice(split + 1) };
}

export function formatValue(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Expand every combination of the axes over a saved workflow file. Returns the
 * resolved axes and one entry per variation with its values and edited file.
 */
export function expandVariations(file, axes) {
  const document = file?.document;
  if (!isRecord(document) || !Array.isArray(document.nodes) || !Array.isArray(document.edges)) {
    throw new Error('Variations need a saved workflow document');
  }
  if (!Array.isArray(axes) || !axes.length) throw new Error('Choose at least one setting to vary');
  const seen = new Set();
  const resolved = axes.map(axis => {
    if (!isRecord(axis)) throw new Error('Invalid variation input');
    const target = resolveTarget(document, axis.key);
    if (seen.has(axis.key)) throw new Error(`${target.label} is listed twice`);
    seen.add(axis.key);
    return { key: axis.key, label: target.label, nodeId: target.node.id, path: target.path,
      values: parseValues(axis.values, target.current, target.label) };
  });
  const count = resolved.reduce((total, axis) => total * axis.values.length, 1);
  if (count > maxVariations) {
    throw new Error(`These values give ${count} variations; the limit is ${maxVariations}`);
  }
  if (count < 2) throw new Error('Give at least two values to compare');
  const variations = [];
  for (let index = 0; index < count; index++) {
    let rest = index;
    const values = {};
    // The last axis changes fastest, as in a nested loop over the listed order.
    for (const axis of [...resolved].reverse()) {
      values[axis.key] = axis.values[rest % axis.values.length];
      rest = Math.floor(rest / axis.values.length);
    }
    const edited = structuredClone(file);
    for (const axis of resolved) {
      const node = edited.document.nodes.find(item => item.id === axis.nodeId);
      node.data = isRecord(node.data) ? node.data : {};
      writePath(node.data, axis.path, values[axis.key]);
    }
    const ordered = Object.fromEntries(resolved.map(axis => [axis.key, values[axis.key]]));
    variations.push({ values: ordered, label: resolved.map(axis => `${axis.path} ${formatValue(ordered[axis.key])}`).join(' · '), file: edited });
  }
  return { axes: resolved.map(({ key, label, values }) => ({ key, label, values })), variations };
}
