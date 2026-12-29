// An edited copy of an Asset Tooling checkout, for tests that need the real producer with one thing changed.
import { expect } from 'bun:test';
import { cp, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type ProducerEdit = readonly (readonly [from: string, to: string])[];
/** Copies `assets` to `copy` and replaces each `[from, to]` of `edit` in the file `path` of the copy. Returns `copy`. */
export async function producerCopy(assets: string, copy: string, path: string, edit: ProducerEdit) {
  await mkdir(copy);
  for (const entry of ['src', 'adapters', 'catalog', 'schemas', 'package.json', 'bunfig.toml', 'tsconfig.json']) {
    if (existsSync(join(assets, entry))) await cp(join(assets, entry), join(copy, entry), { recursive: true });
  }
  await symlink(join(assets, 'node_modules'), join(copy, 'node_modules'));
  let text = await readFile(join(copy, path), 'utf8');
  for (const [from, to] of edit) {
    expect(text.includes(from), `${path} still contains ${from}`).toBe(true);
    text = text.replace(from, to);
  }
  await writeFile(join(copy, path), text);
  return copy;
}
