import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const name = /^[a-z0-9][a-z0-9.-]*$/;
const title = text => text === 'mtree' ? 'MTree' : text.replace(/-/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());

export async function readKit(directory) {
  const root = await realpath(directory);
  async function bytes(path) {
    if (!path.split('/').every(part => name.test(part))) throw new Error('Invalid kit path: ' + path);
    const file = await realpath(join(root, path));
    if (!file.startsWith(root + sep)) throw new Error('Outside kit: ' + path);
    return readFile(file);
  }
  const studio = await Bun.file(join(root, 'studio.json')).exists();
  const manifest = await bytes('manifest.json');
  const entries = JSON.parse(manifest).assets;
  const descriptor = studio || await Bun.file(join(root, 'descriptor.json')).exists()
    ? await bytes(studio ? 'studio.json' : 'descriptor.json')
    : await attachedDescriptor();

  async function attachedDescriptor() {
    const attached = entries.flatMap(entry => entry.attachments ?? []).filter(ref => ref.name.endsWith('-descriptor'));
    if (attached.length !== 1) throw new Error('Expected one kit descriptor attachment');
    return checked(attached[0]);
  }
  const data = JSON.parse(descriptor);
  if (!studio && (data.units !== 'metre' || data.up !== '+Y')) throw new Error('Expected metre, +Y kit');
  const scenes = new Map(entries.map(entry => [entry.key + '/' + entry.variant, entry]));
  const source = { descriptor: digest(descriptor), manifest: digest(manifest) };
  async function checked(ref) {
    const payload = await bytes(ref.path);
    if (digest(payload) !== ref.sha256) throw new Error('Changed kit payload: ' + ref.path);
    return payload;
  }
  return data.assets.map(asset => {
    const { key, collisionMesh } = asset;
    const collision = studio ? 'unreported' : asset.collision;
    const chain = studio ? asset.lodChain : asset.lods;
    if (collisionMesh && (!collisionMesh.vertices?.every(v => v.length === 3 && v.every(Number.isFinite)) ||
        !collisionMesh.triangles?.every(face => face.length === 3 && face.every(i =>
          Number.isInteger(i) && i >= 0 && i < collisionMesh.vertices.length)))) throw new Error('Invalid collision mesh: ' + key);
    if (!name.test(key) || !chain?.levels?.length) throw new Error('Missing asset or levels: ' + key);
    if (collisionMesh ? collisionMesh.shape !== 'triangle-mesh' || !collisionMesh.triangles?.length ||
        !collisionMesh.vertices?.length || collision === 'none' : !studio && collision !== 'none') {
      throw new Error('Unknown collision declaration: ' + key);
    }
    const [family, piece] = studio ? ['studio', key] : key.split('.kit.');
    if (!piece) throw new Error('Expected a kit asset key: ' + key);
    const label = title(piece);
    return { key: studio ? 'studio.' + key : key, label, family: title(family), source, async load(resources) {
      const levels = [];
      for (const level of chain.levels) {
        const ref = scenes.get(key + '/' + level.variant);
        if (!ref || (!studio && ref.observations.triangles !== level.triangles)) throw new Error('LOD mismatch: ' + key + '/' + level.variant);
        const payload = await checked(ref);
        if (ref.path.endsWith('.glb')) {
          levels.push({ ...level, scene: payload.toString('base64'), sha256: ref.sha256 });
          continue;
        }
        const scene = JSON.parse(payload);
        const refs = new Map(ref.resources.map(r => [r.uri ?? r.path, r]));
        for (const item of [...scene.buffers, ...(scene.images ?? [])]) {
          const resource = refs.get(item.uri);
          if (!resource) throw new Error('Undeclared resource: ' + item.uri);
          if (!Object.hasOwn(resources, resource.sha256)) {
            const type = resource.mediaType ?? item.mimeType ?? 'application/octet-stream';
            resources[resource.sha256] = 'data:' + type + ';base64,' + (await checked(resource)).toString('base64');
          }
          item.uri = resource.sha256;
        }
        levels.push({ ...level, scene, sha256: ref.sha256 });
      }
      return { key, label, source, levels, generator: asset.growth?.generator, collisionMesh, collision, bounds: asset.bounds, attach: asset.attach };
    } };
  });
}
