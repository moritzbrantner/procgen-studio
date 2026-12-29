// The data inside a Workshop page: a stock kit's assemblies, the districts built from it and the moving models.
// stock-workshop.ts writes it and workshop-browser.ts reads it. The kit's own files belong to Asset Tooling.
import type { BufferGeometry } from 'three';
import type { Clip } from './motion/chair.ts';
import type { Rest } from './motion/contact.ts';
import type { Drive, Gear, Hinge } from './motion/mechanism.ts';
import type { Role } from './motion/rig.ts';
import type { review } from './motion/support.ts';

export type Vec3 = [x: number, y: number, z: number];
export type Box = { id?: string; min: Vec3; max: Vec3 };
/** A solid: one box, or `boxes`. A hit or hurt volume uses the same shape. */
export type Contact = { role: 'collision' | 'hit' | 'hurt'; boxes?: Box[]; min?: Vec3; max?: Vec3 };
export type ResourceFile = { uri: string; path: string; sha256: string; byteLength: number };
/** One detail level: glTF with its resources, or a GLB cut into `ranges` of shared bytes. */
export type Level = {
  variant: string; path: string; sha256: string; byteLength: number; resources: ResourceFile[];
  triangles?: number; bytes?: number; ranges?: string[]; clips?: string[];
  /** Of a gear drive: the teeth of its two gears. */
  pair?: [driver: number, follower: number];
};
export type MovingLevel = Pick<Level, 'variant'> & Partial<Omit<Level, 'variant'>>;

/** Everything the packer checks and the panels read of a resident's clips. */
type SupportClip = Parameters<typeof review>[2]['clips'][number];
export type ResidentClip = Omit<Role['clips'][number] & SupportClip & Clip, 'source'> & {
  role?: string; rootMotion?: string; defend?: unknown; overlay?: string[];
  social?: Clip['social'] & { seatPelvis?: Vec3 };
  source: { clip: string; animationSha256?: string; recipe?: Transition };
};
export type Attachment = { item: string; socket: string; rest?: Rest };
export type ResidentRole = {
  body: string; bundle: string; fit: string; height: number; attachment?: Attachment; clips: ResidentClip[]; units: string; up: string; facing: string;
};
export type Transition = { name: string; from: string; to: string };
/** One person of residents.json. */
export type Resident = { name: string; fit: string; height: number; attachment?: Attachment; transitions?: Transition[] };

export type DriveRig = Drive & { key: string; type: 'drive'; stock: string[]; gears: Gear[]; pairs: [number, number][] };
export type HingeRig = Hinge & { key: string; type: 'hinge'; stock: string[]; leaf: string[] };
export type Rig = DriveRig | HingeRig;

export type LodLevel = { referenceMaxDistance?: number | null };
export type Slider = {
  kind: 'door' | 'shutter'; closed: boolean; contact: string; travel: Vec3; min: Vec3; max: Vec3;
  groups: { primitive: number; vertices: number[] }[];
};
export type SurfaceLayers = Record<string, number>;
export type SurfaceOptions = { weather?: number; layers?: SurfaceLayers };
export type PartOptions = SurfaceOptions & { family?: string };
type Common = { key: string; contacts: Contact[]; path?: Vec3[]; min?: Vec3; max?: Vec3 };
export type Assembly = Common & {
  kind?: undefined; options: PartOptions; levels: Level[]; chain?: { levels: LodLevel[] }; sliders?: Slider[]; min: Vec3; max: Vec3; stops?: undefined; rig?: undefined;
};
export type Stop = { key: string; row: number; col: number; index: number };
export type District = Common & {
  kind?: undefined; options?: undefined; levels: Level[]; seed: number; stops: Stop[]; path: Vec3[]; buildings: unknown[]; length: number;
  min: Vec3; max: Vec3; chain?: undefined; sliders?: undefined; rig?: undefined;
};
export type Moving = Common & {
  options: PartOptions; chain?: undefined; sliders?: undefined; stops?: undefined;
} & (
  | { kind: 'resident' | 'habitat'; role?: ResidentRole | undefined; levels: Level[]; rig?: undefined }
  | { kind: 'mechanism'; role?: undefined; levels: MovingLevel[]; rig: Rig }
);
export type Item = Assembly | District | Moving;

/** A finish profile: values for every assembly, and per family what differs. */
export type Profile = { version?: number; defaults?: SurfaceOptions; overrides?: Record<string, SurfaceOptions> };
export type GltfDocument = { buffers: { uri: string }[]; images: { uri: string }[] };
export type WorkshopData = {
  parts: Assembly[]; districts: District[]; motion: Moving[]; models: Record<string, GltfDocument>; blobs: Record<string, string>; spec: Profile; worker: string;
};
export type ChangedGeometry = ReadonlySet<BufferGeometry>;
