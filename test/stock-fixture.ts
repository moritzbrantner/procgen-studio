import {join} from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export async function loadStock(dir,parts,key){
  const level=parts.find(p=>p.key===key).levels[0];
  const model=await Bun.file(join(dir,level.path)).json();
  for(const entry of [...model.buffers,...model.images]){
    const {path}=level.resources.find(r=>r.uri===entry.uri);
    const file=await Bun.file(join(dir,path)).arrayBuffer();
    entry.uri='data:application/octet-stream;base64,'+Buffer.from(file).toString('base64');
  }
  return (await new GLTFLoader().parseAsync(model,'')).scene;
}
