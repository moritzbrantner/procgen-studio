import {expect,test} from 'bun:test';
import {assemble,ranges} from '../projects/geometry/motion/resources.ts';

test('a shared image survives different headers, padding, short tracks and independent loads',()=>{
  const blobs: Record<string,string> = {};
  function pack(offset: number) {
    const header = JSON.stringify({bufferViews:[{byteOffset:offset,byteLength:4609},{byteOffset:offset+4612,byteLength:4}],
      animations:[{samplers:[{input:0,output:0}]}],accessors:[{bufferView:1}]});
    const bytes=Buffer.alloc(28+header.length+offset+4616);
    bytes.writeUInt32LE(header.length,12);
    bytes.write(header,20);
    bytes.fill(28,28+header.length+offset,28+header.length+offset+4609);
    bytes.writeFloatLE(.7,bytes.length-4);
    const level={bytes:bytes.length,ranges:ranges(bytes).map(part=>{
      const key=Bun.hash(part).toString();
      blobs[key]=part.toString('base64');
      return key;
    })};
    return {level,bytes};
  }
  const a=pack(0),b=pack(12);
  const shared=a.level.ranges.find(id=>b.level.ranges.includes(id) && blobs[id]!.length>4000)!;
  expect(shared).toBeDefined();
  const copy=Buffer.from(assemble(a.level,blobs));
  expect(copy.equals(a.bytes)).toBe(true);
  copy.fill(1);
  expect(Buffer.from(assemble(b.level,blobs)).equals(b.bytes)).toBe(true);
  delete blobs[shared];
  expect(()=>assemble(b.level,blobs)).toThrow('Missing GLB');
});
