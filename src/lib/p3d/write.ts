import { BinWriter } from "./binary";
import type { Lod, P3dModel } from "./types";

export function writeP3d(model: P3dModel): Uint8Array {
  const w = new BinWriter(Math.max(1024 * 64, estimateSize(model)));
  w.fourcc("MLOD");
  w.u32(model.version || 257);
  w.u32(model.lods.length);
  for (const lod of model.lods) writeLod(w, lod);
  return w.toUint8Array();
}

function writeLod(w: BinWriter, lod: Lod) {
  w.fourcc("P3DM");
  w.u32(lod.major || 28);
  w.u32(lod.minor || 256);
  w.u32(lod.points.length);
  w.u32(lod.normals.length);
  w.u32(lod.faces.length);
  w.u32(lod.flags || 0);

  for (const p of lod.points) {
    w.f32(p.x);
    w.f32(p.y);
    w.f32(p.z);
    w.u32(p.flags);
  }
  for (const n of lod.normals) {
    w.f32(n[0]);
    w.f32(n[1]);
    w.f32(n[2]);
  }
  for (const f of lod.faces) {
    const nVerts = f.verts.length === 4 ? 4 : 3;
    w.u32(nVerts);
    for (let i = 0; i < 4; i++) {
      const v = f.verts[i];
      if (v) {
        w.u32(v.point);
        w.u32(v.normal);
        w.f32(v.u);
        w.f32(v.v);
      } else {
        w.u32(0);
        w.u32(0);
        w.f32(0);
        w.f32(0);
      }
    }
    w.u32(f.flags);
    w.cstr(f.texture ?? "");
    w.cstr(f.material ?? "");
  }

  w.fourcc("TAGG");
  let sawEof = false;
  for (const tag of lod.tags) {
    w.u8(tag.active ? 1 : 0);
    w.cstr(tag.name);
    w.u32(tag.data.length);
    w.bytes(tag.data);
    if (tag.name === "#EndOfFile#") sawEof = true;
  }
  if (!sawEof) {
    w.u8(1);
    w.cstr("#EndOfFile#");
    w.u32(0);
  }
  w.f32(lod.resolution);
}

function estimateSize(model: P3dModel) {
  let n = 12;
  for (const lod of model.lods) {
    n += 32 + lod.points.length * 16 + lod.normals.length * 12;
    for (const f of lod.faces) {
      n += 4 + 64 + 4 + (f.texture.length + 1) + (f.material.length + 1);
    }
    for (const t of lod.tags) n += 8 + t.name.length + t.data.length;
    n += 4;
  }
  return n + 1024;
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime = "application/octet-stream") {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(text: string, filename: string, mime = "text/plain") {
  downloadBytes(new TextEncoder().encode(text), filename, mime);
}
