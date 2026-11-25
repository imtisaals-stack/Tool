export interface Vertex {
  point: number;
  normal: number;
  u: number;
  v: number;
}

export interface Face {
  verts: Vertex[];
  flags: number;
  texture: string;
  material: string;
}

export interface Point {
  x: number;
  y: number;
  z: number;
  flags: number;
}

export interface Tag {
  active: number;
  name: string;
  data: Uint8Array;
}

export interface NamedSelection {
  name: string;
  points: Uint8Array;
  faces: Uint8Array;
  pointCount: number;
  faceCount: number;
}

export interface Lod {
  major: number;
  minor: number;
  flags: number;
  points: Point[];
  normals: Array<[number, number, number]>;
  faces: Face[];
  tags: Tag[];
  resolution: number;
}

export interface P3dModel {
  version: number;
  lods: Lod[];
  filename: string;
}

export type LodKind =
  | "resolution"
  | "view-gunner"
  | "view-pilot"
  | "view-cargo"
  | "shadow-volume"
  | "shadow-buffer"
  | "geometry"
  | "geometry-simple"
  | "geometry-phys"
  | "memory"
  | "land-contact"
  | "roadway"
  | "paths"
  | "hitpoints"
  | "view-geometry"
  | "fire-geometry"
  | "other";

export type TemplateId =
  | "weapon"
  | "pistol"
  | "launcher"
  | "magazine"
  | "optic"
  | "muzzle"
  | "vehicle"
  | "static";

export type TemplateFamily = "weapon" | "accessory" | "magazine" | "vehicle" | "static";

export type IssueSeverity = "error" | "warn" | "info";

export interface Issue {
  id: string;
  severity: IssueSeverity;
  title: string;
  detail: string;
  fixId?: string;
}

export interface BBox {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
}

export interface PreviewMesh {
  positions: Float32Array;
  normals: Float32Array;
  colors?: Float32Array;
  /** P3D face index for each preview triangle. */
  sourceFaces?: Uint32Array;
  lodIndex: number;
  vertexCount: number;
  triangleCount: number;
}

export interface MemoryPoint {
  name: string;
  index: number;
  x: number;
  y: number;
  z: number;
}

export interface ForgeOptions {
  template: TemplateId;
  className: string;
  displayName: string;
  prefix: string;
  author: string;
  massKg: number;
  magazineName: string;
  ammoName: string;
  addMissingMemory: boolean;
  addGeometry: boolean;
  addFireGeometry: boolean;
  addViewGeometry: boolean;
  addShadowVolume: boolean;
  addLandContact: boolean;
  cleanProperties: boolean;
  dropEmptySelections: boolean;
  dropDuplicateLods: boolean;
  generateConfigs: boolean;
}

export interface AddonFile {
  path: string;
  text?: string;
  bytes?: Uint8Array;
}

export interface ForgeResult {
  model: P3dModel;
  log: string[];
  files: AddonFile[];
}
