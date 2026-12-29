// bun test/stock-resources.integration.ts Workshop.html path/to/runtime
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assemble} from '../projects/geometry/motion/resources.ts';
import type {Moving,WorkshopData} from '../projects/geometry/workshop.ts';
import type {ResidentModel} from './stock-fixture.ts';

const [, , file, folder] = process.argv as [string, string, string, string];
const html = await readFile(file,'utf8');
const marker = '<script id="library" type="application/json">';
const start = html.indexOf(marker);
assert.ok(start>=0);
const {motion,blobs}: Pick<WorkshopData,'motion'|'blobs'> = JSON.parse(html.slice(start+marker.length,html.indexOf('</script>',start)));
const {models}: {models:ResidentModel[]} = JSON.parse(await readFile(join(folder,'index.json'),'utf8'));
assert.equal(motion.length,models.length);
assert.ok(models.length);
for (const {name,levels,role} of models) {
  const packed = motion.find(item=>item.key===name) as Extract<Moving,{kind:'resident'|'habitat'}>;
  assert.deepEqual(packed.role,role);
  assert.equal(packed.levels.length,levels.length);
  const seen = new Set();
  let bytes = 0, unique = 0;
  for (const [index,level] of levels.entries()) {
    const source = await readFile(join(folder,name,level.path));
    const actual = packed.levels[index]!;
    const rebuilt = Buffer.from(assemble(actual,blobs));
    assert.ok(source.equals(rebuilt),name+' '+level.path);
    bytes += source.length;
    for (const id of actual.ranges!) {
      if (!seen.has(id)) unique += Buffer.byteLength(blobs[id]!,'base64');
      seen.add(id);
    }
  }
  console.log({name,levels:levels.length,bytes,unique,saved:bytes-unique});
}
