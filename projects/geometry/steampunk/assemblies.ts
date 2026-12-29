import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { stockKit } from './kit.ts';

export async function assemblyLists(family?: unknown) {
  const parts = stockKit(family);
  const games = join(import.meta.dir, '../game-parts');
  for (const name of (await readdir(games)).sort()) {
    if (name.endsWith('.list.json')) {
      parts.push(await Bun.file(join(games, name)).json());
    }
  }
  return parts;
}
