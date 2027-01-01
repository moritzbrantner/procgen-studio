// The parts of Asset Tooling's Geometry Nodes interface that Studio reads (asset-tooling src/geometry-nodes.ts and
// src/geometry-preview.ts own them). They are loaded from the checkout a project opens, so they are described here and
// not imported. producer.ts checks that the functions exist, and catalog.ts checks a listing before it uses one.

export type GeometryKind = 'mesh' | 'curve' | 'points' | 'instances' | 'any' | 'material';
export type SocketValue = number | boolean | string | number[];
export type FilePrint = { sha256: string; byteLength: number };
export type ProducedFile = FilePrint & { path: string };

/** One socket of a group. Listings from before geometry kinds leave `geometryKind` out. */
export type Socket = {
  name: string;
  type: string;
  geometryKind?: GeometryKind | null;
  description?: string;
  default?: SocketValue | null;
  min?: number | null;
  max?: number | null;
  direction?: 'input' | 'output';
};
export type ListedGroup = {
  name: string;
  description: string;
  inputs: Socket[];
  outputs: Socket[];
  supported: boolean;
  diagnostics: string[];
  family: string;
  role?: 'group' | 'block';
  digest?: string;
};
export type Library = { id: string; version: number; sha256: string };
export type Listing = { schema: string; library: Library; blenderVersion: string; groups: ListedGroup[] };

export type GeometryRequest = {
  schemaVersion: 1;
  group: string;
  values: Record<string, unknown>;
  geometry: Record<string, { glb: string; sidecar?: string } | null>;
  blenderVersion?: string;
};
export type OutputSummary = {
  mesh: { points: number; faces: number; triangles: number } | null;
  instances: { count: number } | null;
  pointCloud: { count: number } | null;
  curves: { count: number; points: number } | null;
};
export type ProducedOutputs = Record<string, { glb: ProducedFile; sidecar: ProducedFile; summary: OutputSummary }>;
export type RunResult = {
  cacheKey: string;
  cache: 'hit' | 'miss';
  blenderVersion: string;
  outputs: ProducedOutputs;
  receipt: ProducedFile;
  generationReceipt: ProducedFile;
};
type RunOptions = { outputDirectory: string; baseDirectory?: string; cacheDirectory?: string };
/** How one Blender step of a run was made; `reason` says why it had a Blender of its own. */
export type BlenderStep = { recipe: string; reason?: string };

type Attribute = { name: string; data: (number | boolean)[] };
export type SidecarSchema = 'geometry-nodes-sidecar-v1' | 'geometry-nodes-sidecar-v2';
export type CurveType = 'CATMULL_ROM' | 'POLY' | 'BEZIER' | 'NURBS';
export type Sidecar = {
  schema: SidecarSchema;
  glb: FilePrint;
  mesh: { points: number; faces: number; triangles: number } | null;
  instances: { count: number } | null;
  pointCloud: { count: number; positions: number[] } | null;
  curves: {
    count: number;
    pointCount: number;
    offsets: number[];
    types: CurveType[];
    cyclic: boolean[];
    resolution: number[];
    positions: number[];
    pointAttributes: Attribute[];
    /** In v2 only: every curve's polyline as Blender evaluated it. */
    evaluated?: { pointCount: number; offsets: number[]; positions: number[] };
  } | null;
};

export type PreviewPhase =
  | { phase: 'building'; group: string; family?: string; expectedSeconds?: number | null }
  | { phase: 'running'; group: string; family?: string }
  | { phase: 'ordinary'; group: string; reason: string };
export type PreviewResult = { outputs: ProducedOutputs } & (
  | { preview: true; built: boolean; buildSeconds: number; timing: Record<string, number> }
  | { preview: false; reason: string; cache: 'hit' | 'miss' }
);
export type PreviewSession = {
  run(request: GeometryRequest, options: { outputDirectory: string; signal?: AbortSignal; onPhase?: (phase: PreviewPhase) => void }): Promise<PreviewResult>;
  close(): Promise<void>;
};

/** The module Asset Tooling exports as `./operations/geometry-nodes`. The optional functions came later. */
export type GeometryOperations = {
  listGeometryNodeGroups(options: { cacheDirectory: string }): Promise<Listing>;
  listGeometryOperations?(options: { cacheDirectory: string }): Promise<Listing>;
  runGeometryNodeGroup(request: GeometryRequest, options: RunOptions): Promise<RunResult>;
  normalizeGeometryNodeValues(group: CheckedGroup, request: GeometryRequest): { values: Record<string, SocketValue> };
  parseGeometrySidecar(value: unknown): Sidecar;
  geometryNodesSources(): Promise<{ runner: { sha256: string }; interchange: { sha256: string }; digests: { families: Record<string, string> } }>;
  withWarmGeometryNodes?<Result>(body: () => Promise<Result>, options: WarmOptions): Promise<Result>;
  geometryKindAccepts?(input: GeometryKind, output: GeometryKind): boolean;
  /** The meshes of a run that live on whole in a later step's output, as the GLB paths the requests name. */
  carriedMeshes?(nodes: Iterable<{ group?: string | undefined; request?: GeometryRequest | undefined }>): Set<string>;
};
/** What the producer's own check needs of a group. */
export type CheckedGroup = { name: string; inputs: Socket[]; outputs: Socket[]; supported: boolean; diagnostics: string[] };
export type WarmOptions = { cacheDirectory: string; signal?: AbortSignal; steps?: BlenderStep[] };
export type PreviewModule = { openGeometryPreview?(options: { cacheDirectory: string }): PreviewSession };
