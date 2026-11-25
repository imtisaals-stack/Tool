import { firstVisualLod, lodKind, namedSelectionsOf } from "./lod";
import type { Lod, P3dModel, PreviewMesh } from "./types";

const PALETTE = [
  [0.72, 0.74, 0.78],
  [0.55, 0.6, 0.66],
  [0.42, 0.48, 0.54],
  [0.78, 0.7, 0.62],
  [0.6, 0.64, 0.58],
];

export function pickPreviewLod(model: P3dModel, preferred?: number): Lod {
  if (preferred != null && model.lods[preferred]) return model.lods[preferred]!;
  const res = model.lods
    .map((l, i) => ({ l, i, kind: lodKind(l) }))
    .filter((x) => x.kind === "resolution");
  if (res.length === 0) return model.lods[0]!;
  // Prefer a mid LOD so 50k-face rifles stay interactive.
  const sorted = res.sort((a, b) => a.l.faces.length - b.l.faces.length);
  const mid = sorted[Math.min(sorted.length - 1, Math.max(0, sorted.length - 2))];
  return (sorted.find((s) => s.l.faces.length <= 8000) ?? mid ?? sorted[0]!).l;
}

export function lodToPreview(lod: Lod, lodIndex: number, highlight?: string | null): PreviewMesh {
  let tris = 0;
  for (const f of lod.faces) tris += f.verts.length === 4 ? 2 : 1;
  const positions = new Float32Array(tris * 9);
  const normals = new Float32Array(tris * 9);
  const colors = new Float32Array(tris * 9);
  const sourceFaces = new Uint32Array(tris);

  const texIndex = new Map<string, number>();
  const highlighted = highlight
    ? namedSelectionsOf(lod).find((s) => s.name.toLowerCase() === highlight.toLowerCase())
    : undefined;
  let t = 0;
  let o = 0;
  lod.faces.forEach((face, faceIndex) => {
    const key = face.texture || face.material || "";
    let ci = texIndex.get(key);
    if (ci === undefined) {
      ci = texIndex.size % PALETTE.length;
      texIndex.set(key, ci);
    }
    const hot = highlighted?.faces[faceIndex];
    const col = hot ? ([0.86, 0.58, 0.32] as const) : PALETTE[ci]!;
    const idx = face.verts.map((v) => v.point);
    const fans = face.verts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    for (let i = 0; i < fans.length; i += 3) {
      const ia = idx[fans[i]!]!;
      const ib = idx[fans[i + 1]!]!;
      const ic = idx[fans[i + 2]!]!;
      const a = lod.points[ia];
      const b = lod.points[ib];
      const c = lod.points[ic];
      if (!a || !b || !c) continue;
      const e1x = b.x - a.x,
        e1y = b.y - a.y,
        e1z = b.z - a.z;
      const e2x = c.x - a.x,
        e2y = c.y - a.y,
        e2z = c.z - a.z;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      for (const p of [a, b, c]) {
        positions[o] = p.x;
        positions[o + 1] = p.y;
        positions[o + 2] = p.z;
        normals[o] = nx;
        normals[o + 1] = ny;
        normals[o + 2] = nz;
        colors[o] = col[0]!;
        colors[o + 1] = col[1]!;
        colors[o + 2] = col[2]!;
        o += 3;
      }
      sourceFaces[t] = faceIndex;
      t++;
    }
  });

  return {
    positions: positions.subarray(0, o),
    normals: normals.subarray(0, o),
    colors: colors.subarray(0, o),
    sourceFaces: sourceFaces.subarray(0, t),
    lodIndex,
    vertexCount: o / 3,
    triangleCount: t,
  };
}

export function previewOf(model: P3dModel, lodIndex: number | null, highlight?: string | null): PreviewMesh {
  const lod =
    lodIndex != null && model.lods[lodIndex] ? model.lods[lodIndex]! : pickPreviewLod(model);
  const index = model.lods.indexOf(lod);
  return lodToPreview(lod, index, highlight);
}

export function visualStats(model: P3dModel) {
  const lod = firstVisualLod(model.lods);
  if (!lod) return { points: 0, faces: 0 };
  return { points: lod.points.length, faces: lod.faces.length };
}
