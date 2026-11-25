import { BinReader } from "./binary";
import type { Face, Lod, P3dModel, Point, Tag, Vertex } from "./types";

export function parseP3d(buffer: ArrayBuffer | Uint8Array, filename = "model.p3d"): P3dModel {
  const r = new BinReader(buffer);
  if (r.remaining() < 12) throw new Error("File is too small to be a P3D.");

  const sig = r.fourcc();
  if (sig === "ODOL") {
    throw new Error(
      "This P3D is binarized (ODOL). Config Forge needs an unbinarized MLOD from Object Builder or Blender.",
    );
  }
  if (sig !== "MLOD") {
    throw new Error(`Not an MLOD P3D (got "${sig}"). Export unbinarized from Object Builder.`);
  }

  const version = r.u32();
  const nLods = r.u32();
  if (nLods < 1 || nLods > 256) throw new Error(`Unreasonable LOD count (${nLods}).`);

  const lods: Lod[] = [];
  for (let i = 0; i < nLods; i++) {
    lods.push(readLod(r, i));
  }

  return { version, lods, filename };
}

function readLod(r: BinReader, index: number): Lod {
  const sig = r.fourcc();
  if (sig !== "P3DM" && sig !== "SP3X") {
    throw new Error(`LOD ${index}: expected P3DM, got "${sig}" at offset ${r.off - 4}.`);
  }
  const major = r.u32();
  const minor = r.u32();
  const nPoints = r.u32();
  const nNormals = r.u32();
  const nFaces = r.u32();
  const flags = r.u32();

  if (nPoints > 5_000_000 || nFaces > 5_000_000) {
    throw new Error(`LOD ${index}: point/face count looks corrupt (${nPoints}/${nFaces}).`);
  }

  const points: Point[] = new Array(nPoints);
  for (let i = 0; i < nPoints; i++) {
    points[i] = { x: r.f32(), y: r.f32(), z: r.f32(), flags: r.u32() };
  }

  const normals: Array<[number, number, number]> = new Array(nNormals);
  for (let i = 0; i < nNormals; i++) {
    normals[i] = [r.f32(), r.f32(), r.f32()];
  }

  const faces: Face[] = new Array(nFaces);
  for (let i = 0; i < nFaces; i++) {
    const nVerts = r.u32();
    const slots: Vertex[] = [];
    for (let k = 0; k < 4; k++) {
      slots.push({ point: r.u32(), normal: r.u32(), u: r.f32(), v: r.f32() });
    }
    const faceFlags = r.u32();
    const texture = r.cstr();
    const material = r.cstr();
    const count = nVerts === 4 ? 4 : 3;
    faces[i] = {
      verts: slots.slice(0, count),
      flags: faceFlags,
      texture,
      material,
    };
  }

  const tagSig = r.fourcc();
  if (tagSig !== "TAGG") {
    throw new Error(`LOD ${index}: expected TAGG, got "${tagSig}".`);
  }

  const tags: Tag[] = [];
  let guard = 0;
  while (guard++ < 10_000) {
    const active = r.u8();
    const name = r.cstr();
    const nBytes = r.u32();
    if (nBytes > r.remaining()) {
      throw new Error(`LOD ${index}: tag "${name}" overruns the file.`);
    }
    const data = r.bytes(nBytes);
    tags.push({ active, name, data });
    if (name === "#EndOfFile#") break;
  }

  const resolution = r.f32();
  return { major, minor, flags, points, normals, faces, tags, resolution };
}

export function isMlod(buffer: ArrayBuffer | Uint8Array) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 4) return false;
  return (
    bytes[0] === 0x4d &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x4f &&
    bytes[3] === 0x44
  );
}
