import { bboxOf } from "../p3d/lod";
import type { Lod, Point } from "../p3d/types";

export type MeshRegion =
  | "muzzle"
  | "stock"
  | "grip"
  | "top"
  | "bottom"
  | "front"
  | "rear"
  | "left"
  | "right";

export interface MeshPick {
  lodIndex: number;
  faceIndex: number;
  x: number;
  y: number;
  z: number;
  selections: string[];
  faces: number[];
}

export function faceCentroid(lod: Lod, faceIndex: number): Point | null {
  const face = lod.faces[faceIndex];
  if (!face || face.verts.length === 0) return null;
  let x = 0,
    y = 0,
    z = 0,
    n = 0;
  for (const v of face.verts) {
    const p = lod.points[v.point];
    if (!p) continue;
    x += p.x;
    y += p.y;
    z += p.z;
    n++;
  }
  if (!n) return null;
  return { x: x / n, y: y / n, z: z / n, flags: 0 };
}

/** Faces sharing vertices with the click, staying near that point. */
export function clusterFaces(lod: Lod, start: number, limit = 100): number[] {
  if (!lod.faces[start]) return [];
  const owners: number[][] = Array.from({ length: lod.points.length }, () => []);
  lod.faces.forEach((face, index) => {
    for (const vert of face.verts) owners[vert.point]?.push(index);
  });
  const origin = faceCentroid(lod, start);
  if (!origin) return [start];
  const box = bboxOf(lod.points);
  const reach = Math.max(Math.hypot(...box.size) * 0.16, 0.015);
  const seen = new Set<number>([start]);
  const queue = [start];
  const out: number[] = [];
  while (queue.length && out.length < limit) {
    const index = queue.shift()!;
    const centre = faceCentroid(lod, index);
    if (!centre) continue;
    const dist = Math.hypot(centre.x - origin.x, centre.y - origin.y, centre.z - origin.z);
    if (index !== start && dist > reach) continue;
    out.push(index);
    const face = lod.faces[index];
    if (!face) continue;
    for (const vert of face.verts) {
      for (const next of owners[vert.point] ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return out;
}

export function facesInRegion(lod: Lod, region: MeshRegion): number[] {
  if (lod.faces.length === 0) return [];
  const box = bboxOf(lod.points, lod.points.length > 32 ? 0.02 : 0);
  const dims: Array<[0 | 1 | 2, number]> = [
    [0, box.size[0]],
    [1, box.size[1]],
    [2, box.size[2]],
  ];
  dims.sort((a, b) => b[1] - a[1]);
  const barrel = dims[0]![0];
  const up = dims[1]![0];
  const side = dims[2]![0];
  const centres = lod.faces.map((_, i) => faceCentroid(lod, i));
  const axisOf = (p: Point | null, axis: 0 | 1 | 2) => (p ? [p.x, p.y, p.z][axis]! : 0);
  const barrelValues = centres.map((c) => axisOf(c, barrel));
  const minB = Math.min(...barrelValues);
  const maxB = Math.max(...barrelValues);
  const span = maxB - minB || 1;
  const thinEnd = thinnerEnd(centres, barrel, minB, maxB, span);
  const muzzleHigh = thinEnd === "max";

  const picked: number[] = [];
  centres.forEach((centre, index) => {
    if (!centre) return;
    const b = (axisOf(centre, barrel) - minB) / span;
    const u = (axisOf(centre, up) - box.min[up]) / (box.size[up] || 1);
    const s = (axisOf(centre, side) - box.min[side]) / (box.size[side] || 1);
    const atMuzzle = muzzleHigh ? b > 0.82 : b < 0.18;
    const atStock = muzzleHigh ? b < 0.2 : b > 0.8;
    const hit =
      region === "muzzle" || region === "front"
        ? atMuzzle
        : region === "stock" || region === "rear"
          ? atStock
          : region === "grip"
            ? u < 0.35 && b > 0.25 && b < 0.7
            : region === "top"
              ? u > 0.78
              : region === "bottom"
                ? u < 0.22
                : region === "left"
                  ? s < 0.22
                  : s > 0.78;
    if (hit) picked.push(index);
  });
  return picked;
}

function thinnerEnd(
  centres: Array<Point | null>,
  barrel: 0 | 1 | 2,
  minB: number,
  maxB: number,
  span: number,
) {
  const score = (high: boolean) => {
    let n = 0;
    let spread = 0;
    for (const centre of centres) {
      if (!centre) continue;
      const coord = [centre.x, centre.y, centre.z][barrel]!;
      const t = (coord - minB) / span;
      if (high ? t < 0.82 : t > 0.18) continue;
      n++;
      const other = barrel === 0 ? centre.y : centre.x;
      spread += Math.abs(other);
    }
    return n === 0 ? Infinity : spread / n;
  };
  return score(true) < score(false) ? "max" : "min";
}
