// Expand a saved workflow into variations over node settings. Pure and shared by
// the CLI, the local server and the browser editor.
import { isRecord } from './project.ts';

/** A value one setting can take. */
export type Setting = string | number | boolean;
/** One varied setting as a person gives it: `nodeId.path`, and its values as text. */
export type Axis = { key: string; values: string };
export type ResolvedAxis = { key: string; label: string; values: Setting[] };
type Data = Record<string, unknown>;
type Port = { id: string };
/** The parts of a saved graph that variations read. The rest of the file is copied as it is. */
export type VariedDocument = {
  nodes: { id: string; label?: string; data?: Data; inputs?: Port[] }[];
  edges: { sourceNodeId: string; targetNodeId: string; targetPortId: string }[];
};
export type VariedFile = { document: VariedDocument };
export type Variation = { label: string; values: Record<string, Setting>; file: VariedFile };

export const maxVariations = 16;

const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const rangePattern = /^\s*([^.:\s][^:]*?)\s*\.\.\s*([^:]+?)\s*(?::\s*(.+?))?\s*$/;

function readPath(data: Data, path: string): unknown {
  let value: unknown = data;
  for (const part of path.split('.')) {
    if (!isRecord(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

function writePath(data: Data, path: string, value: unknown) {
  const parts = path.split('.'), last = parts.pop() ?? path;
  let target = data;
  for (const part of parts) {
    const inner = target[part];
    const next = isRecord(inner) ? inner : {};
    target[part] = next;
    target = next;
  }
  target[last] = value;
}

function number(token: string, label: string) {
  if (!numberPattern.test(token)) throw new Error(`${label}: ${JSON.stringify(token)} is not a number`);
  const value = Number(token);
  if (!Number.isFinite(value)) throw new Error(`${label}: ${JSON.stringify(token)} is not a finite number`);
  return value;
}

/** Return the node and data path addressed by `nodeId.path`, preferring the longest matching node ID. */
export function resolveTarget(document: VariedDocument, key: unknown) {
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
  return { key, node, path, label, current };
}

/** Parse a comma-separated list or an inclusive numeric range `start..end[:step]`. */
export function parseValues(text: unknown, current: unknown, label = 'Values'): Setting[] {
  if (typeof text !== 'string' || !text.trim()) throw new Error(`${label}: give at least one value`);
  const numeric = typeof current === 'number';
  const range = (numeric || current === undefined) && !text.includes(',') ? rangePattern.exec(text) : null;
  let values: Setting[];
  if (range) {
    const [, start = '', end = '', step = '1'] = range;
    const [a, b, size] = [number(start, label), number(end, label), number(step, label)];
    if (size <= 0) throw new Error(`${label}: the range step must be positive`);
    if (b < a) throw new Error(`${label}: the range must not run backwards`);
    const count = Math.floor((b - a) / size + 1e-9) + 1;
    if (count > maxVariations) throw new Error(`${label}: the range gives ${count} values; the limit is ${maxVariations}`);
    // Round away floating-point drift such as 0.30000000000000004.
    values = Array.from({ length: count }, (_, i) => Number((a + i * size).toPrecision(12)));
  } else {
    const tokens = text.split(',').map(token => token.trim());
    values = tokens;
    if (tokens.some(token => !token)) throw new Error(`${label}: remove the empty value`);
    if (numeric || (current === undefined && tokens.every(token => numberPattern.test(token)))) {
      values = tokens.map(token => number(token, label));
    } else if (typeof current === 'boolean' || (current === undefined && tokens.every(token => /^(true|false)$/i.test(token)))) {
      values = tokens.map(token => {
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
export function parseAxisArgument(argument: string): Axis {
  const split = argument.indexOf('=');
  if (split < 1) throw new Error(`--vary ${argument}: expected node.setting=values`);
  return { key: argument.slice(0, split).trim(), values: argument.slice(split + 1) };
}

export function formatValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

const hasDocument = (file: unknown): file is VariedFile => isRecord(file) && isRecord(file.document) &&
  Array.isArray(file.document.nodes) && Array.isArray(file.document.edges);

/**
 * Expand every combination of the axes over a saved workflow file. Returns the
 * resolved axes and one entry per variation with its values and edited file.
 */
export function expandVariations(file: unknown, axes: unknown): { axes: ResolvedAxis[]; variations: Variation[] } {
  if (!hasDocument(file)) throw new Error('Variations need a saved workflow document');
  const { document } = file;
  if (!Array.isArray(axes) || !axes.length) throw new Error('Choose at least one setting to vary');
  const seen = new Set<string>();
  const resolved = axes.map((axis: unknown) => {
    if (!isRecord(axis)) throw new Error('Invalid variation input');
    const target = resolveTarget(document, axis.key);
    if (seen.has(target.key)) throw new Error(`${target.label} is listed twice`);
    seen.add(target.key);
    return { key: target.key, label: target.label, nodeId: target.node.id, path: target.path,
      values: parseValues(axis.values, target.current, target.label) };
  });
  const count = resolved.reduce((total, axis) => total * axis.values.length, 1);
  if (count > maxVariations) {
    throw new Error(`These values give ${count} variations; the limit is ${maxVariations}`);
  }
  if (count < 2) throw new Error('Give at least two values to compare');
  const variations: Variation[] = [];
  for (let index = 0; index < count; index++) {
    let rest = index;
    const values: Record<string, Setting> = {};
    // The last axis changes fastest, as in a nested loop over the listed order.
    for (const axis of [...resolved].reverse()) {
      const value = axis.values[rest % axis.values.length];
      if (value !== undefined) values[axis.key] = value;
      rest = Math.floor(rest / axis.values.length);
    }
    const edited = structuredClone(file);
    for (const axis of resolved) {
      const node = edited.document.nodes.find(item => item.id === axis.nodeId);
      if (!node) continue;
      const data = isRecord(node.data) ? node.data : {};
      node.data = data;
      writePath(data, axis.path, values[axis.key]);
    }
    const ordered = Object.fromEntries(resolved.flatMap(({ key }) => values[key] === undefined ? [] : [[key, values[key]]]));
    variations.push({ values: ordered, label: resolved.map(axis => `${axis.path} ${formatValue(ordered[axis.key])}`).join(' · '), file: edited });
  }
  return { axes: resolved.map(({ key, label, values }) => ({ key, label, values })), variations };
}
