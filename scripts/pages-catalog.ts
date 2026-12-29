// Refresh the offline Geometry palette from the same listing and finishes as local Studio.
import { join } from 'node:path';
import { loadProducer } from '../projects/geometry/producer.ts';
import { readFinishes } from '../projects/geometry/stock-palette.ts';
import { openProducers } from '../src/producers.ts';

const root = join(import.meta.dir, '..');
const { paths } = await openProducers({}, root, ['asset-tooling']);
const assets = paths['asset-tooling'];
const producer = await loadProducer(assets);
const listing = await producer.list({ cacheDirectory: join(root, 'artifacts/geometry/.geometry-cache') });
const finishes = readFinishes(await Bun.file(join(assets, 'adapters/blender/geometry_nodes/stock.py')).text());
await Bun.write(join(root, 'site/geometry.json'), JSON.stringify({ revision: producer.identity.revision, listing, finishes }) + '\n');
