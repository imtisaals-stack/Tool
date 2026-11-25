import type { BBox, Lod, LodKind, NamedSelection, Point, Tag } from "./types";

const SPECIAL: Array<{ res: number; kind: LodKind; label: string }> = [
  { res: 1e13, kind: "geometry", label: "Geometry" },
  { res: 2e13, kind: "geometry-simple", label: "Geometry Simple" },
  { res: 4e13, kind: "geometry-phys", label: "Geometry Phys" },
  { res: 1e15, kind: "memory", label: "Memory" },
  { res: 2e15, kind: "land-contact", label: "Land Contact" },
  { res: 3e15, kind: "roadway", label: "Roadway" },
  { res: 4e15, kind: "paths", label: "Paths" },
  { res: 5e15, kind: "hitpoints", label: "Hitpoints" },
  { res: 6e15, kind: "view-geometry", label: "View Geometry" },
  { res: 7e15, kind: "fire-geometry", label: "Fire Geometry" },
];

export const LOD_RES = {
  geometry: 1e13,
  geometrySimple: 2e13,
  geometryPhys: 4e13,
  memory: 1e15,
  landContact: 2e15,
  hitpoints: 5e15,
  viewGeometry: 6e15,
  fireGeometry: 7e15,
  viewPilot: 1100,
  shadowVolume: 10000,
  shadowVolume10: 10010,
  shadowBuffer: 11000,
  shadowBuffer10: 11010,
} as const;

export function classifyLod(res: number): { kind: LodKind; label: string } {
  if (res < 900) return { kind: "resolution", label: `Resolution ${trimNum(res)}` };
  if (Math.abs(res - 1000) < 0.5) return { kind: "view-gunner", label: "View Gunner" };
  if (Math.abs(res - 1100) < 0.5) return { kind: "view-pilot", label: "View Pilot" };
  if (res >= 1000 && res < 1100) return { kind: "view-gunner", label: `View Gunner ${trimNum(res)}` };
  if (res >= 1100 && res < 1200) return { kind: "view-pilot", label: `View Pilot ${trimNum(res)}` };
  if (res >= 1200 && res < 1300) return { kind: "view-cargo", label: `View Cargo ${trimNum(res - 1200)}` };
  if (res >= 10000 && res < 11000)
    return { kind: "shadow-volume", label: `Shadow Volume ${trimNum(res - 10000)}` };
  if (res >= 11000 && res < 12000)
    return { kind: "shadow-buffer", label: `Shadow Buffer ${trimNum(res - 11000)}` };
  for (const s of SPECIAL) {
    if (relEq(res, s.res)) return { kind: s.kind, label: s.label };
  }
  return { kind: "other", label: `LOD ${res.toExponential(2)}` };
}

function relEq(a: number, b: number) {
  return Math.abs(a - b) / Math.max(Math.abs(b), 1) < 1e-4;
}

function trimNum(n: number) {
  return Number.parseFloat(n.toPrecision(6)).toString();
}

export function lodKind(lod: Lod) {
  return classifyLod(lod.resolution).kind;
}

export function lodLabel(lod: Lod) {
  return classifyLod(lod.resolution).label;
}

export function findLod(lods: Lod[], kind: LodKind) {
  return lods.find((l) => lodKind(l) === kind);
}

export function findLodByRes(lods: Lod[], res: number) {
  return lods.find((l) => relEq(l.resolution, res));
}

export function bboxOf(points: Point[], percentile = 0): BBox {
  if (points.length === 0) {
    return {
      min: [0, 0, 0],
      max: [0, 0, 0],
      size: [0, 0, 0],
      center: [0, 0, 0],
    };
  }
  let xs = points.map((p) => p.x);
  let ys = points.map((p) => p.y);
  let zs = points.map((p) => p.z);
  if (percentile > 0 && points.length > 16) {
    xs = xs.slice().sort((a, b) => a - b);
    ys = ys.slice().sort((a, b) => a - b);
    zs = zs.slice().sort((a, b) => a - b);
    const lo = Math.floor(points.length * percentile);
    const hi = Math.max(lo + 1, Math.ceil(points.length * (1 - percentile)) - 1);
    xs = xs.slice(lo, hi + 1);
    ys = ys.slice(lo, hi + 1);
    zs = zs.slice(lo, hi + 1);
  }
  const min: [number, number, number] = [Math.min(...xs), Math.min(...ys), Math.min(...zs)];
  const max: [number, number, number] = [Math.max(...xs), Math.max(...ys), Math.max(...zs)];
  const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const center: [number, number, number] = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];
  return { min, max, size, center };
}

export function firstVisualLod(lods: Lod[]) {
  return lods.find((l) => lodKind(l) === "resolution") ?? lods[0];
}

export function propertyTags(lod: Lod): Array<{ key: string; value: string; tag: Tag }> {
  const out: Array<{ key: string; value: string; tag: Tag }> = [];
  for (const tag of lod.tags) {
    if (tag.name !== "#Property#") continue;
    const key = cstrFrom(tag.data, 0, 64);
    const value = cstrFrom(tag.data, 64, 64);
    out.push({ key, value, tag });
  }
  return out;
}

export function propertiesOf(lod: Lod): Record<string, string> {
  const rec: Record<string, string> = {};
  for (const p of propertyTags(lod)) rec[p.key] = p.value;
  return rec;
}

export function namedSelectionsOf(lod: Lod): NamedSelection[] {
  const npts = lod.points.length;
  const nfac = lod.faces.length;
  const out: NamedSelection[] = [];
  for (const tag of lod.tags) {
    if (tag.name.startsWith("#")) continue;
    if (tag.data.length !== npts + nfac) continue;
    const points = tag.data.subarray(0, npts);
    const faces = tag.data.subarray(npts);
    let pointCount = 0;
    let faceCount = 0;
    for (let i = 0; i < points.length; i++) if (points[i]) pointCount++;
    for (let i = 0; i < faces.length; i++) if (faces[i]) faceCount++;
    out.push({ name: tag.name, points, faces, pointCount, faceCount });
  }
  return out;
}

export function selectionNames(lod: Lod) {
  return namedSelectionsOf(lod).map((s) => s.name);
}

export function cstrFrom(data: Uint8Array, start: number, size: number) {
  let end = start;
  const limit = Math.min(data.length, start + size);
  while (end < limit && data[end] !== 0) end++;
  let s = "";
  for (let i = start; i < end; i++) s += String.fromCharCode(data[i]!);
  return s;
}

export function makePropertyData(key: string, value: string) {
  const data = new Uint8Array(128);
  const k = key.slice(0, 63);
  const v = value.slice(0, 63);
  for (let i = 0; i < k.length; i++) data[i] = k.charCodeAt(i) & 0xff;
  for (let i = 0; i < v.length; i++) data[64 + i] = v.charCodeAt(i) & 0xff;
  return data;
}

export function makeSelectionData(pointMask: Uint8Array, faceMask: Uint8Array) {
  const data = new Uint8Array(pointMask.length + faceMask.length);
  data.set(pointMask, 0);
  data.set(faceMask, pointMask.length);
  return data;
}

export function cloneLod(lod: Lod): Lod {
  return {
    major: lod.major,
    minor: lod.minor,
    flags: lod.flags,
    points: lod.points.map((p) => ({ ...p })),
    normals: lod.normals.map((n) => [n[0], n[1], n[2]] as [number, number, number]),
    faces: lod.faces.map((f) => ({
      flags: f.flags,
      texture: f.texture,
      material: f.material,
      verts: f.verts.map((v) => ({ ...v })),
    })),
    tags: lod.tags.map((t) => ({
      active: t.active,
      name: t.name,
      data: t.data.slice(),
    })),
    resolution: lod.resolution,
  };
}

export function cloneModel<T extends { lods: Lod[]; version: number; filename: string }>(model: T): T {
  return {
    ...model,
    lods: model.lods.map(cloneLod),
  };
}

export const KEEP_PROPERTIES = new Set([
  "autocenter",
  "lodnoshadow",
  "forcenotalpha",
  "sbsource",
  "prefershadowvolume",
  "canocclude",
  "canbeoccluded",
  "class",
  "map",
]);

export function isJunkPropertyKey(key: string) {
  const k = key.trim().toLowerCase();
  if (!k) return true;
  if (k.startsWith("-")) return true;
  if (k.includes("<")) return true;
  if (KEEP_PROPERTIES.has(k)) return false;
  return true;
}
