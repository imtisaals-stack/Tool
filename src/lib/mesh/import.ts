import { makePropertyData, makeSelectionData } from "../p3d/lod";
import type { Face, Lod, P3dModel, Point, Tag } from "../p3d/types";

export type ImportUnits = "auto" | "m" | "cm" | "mm" | "in";
export type UpAxis = "y" | "z";

export interface ImportOptions {
  units: ImportUnits;
  upAxis: UpAxis;
}

export interface ImportedMesh {
  format: string;
  triangles: number;
  groups: string[];
  /** Positions already converted to Arma metres, Y-up. */
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** 3 indices per triangle. */
  indices: Uint32Array;
  /** Group name per triangle. */
  groupOf: string[];
  scaleApplied: number;
  unitGuess: string;
  notes: string[];
}

const EXT: Record<string, string> = {
  stl: "stl",
  obj: "obj",
  ply: "ply",
  off: "off",
  gltf: "gltf",
  glb: "glb",
};

export function meshExtension(filename: string) {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return EXT[ext] ?? null;
}

export function importMeshFile(
  filename: string,
  buffer: ArrayBuffer,
  options: ImportOptions,
): ImportedMesh {
  const kind = meshExtension(filename);
  if (!kind) throw new Error(`Unsupported mesh “${filename}”. Use P3D, STL, OBJ, PLY, OFF, glTF or GLB.`);
  if (kind === "stl") return finish(parseStl(buffer), "STL", options);
  if (kind === "obj") return finish(parseObj(decodeText(buffer)), "OBJ", options);
  if (kind === "ply") return finish(parsePly(buffer), "PLY", options);
  if (kind === "off") return finish(parseOff(decodeText(buffer)), "OFF", options);
  return finish(parseGltf(buffer, kind === "glb"), kind === "glb" ? "GLB" : "glTF", options);
}

interface RawTri {
  p: Array<[number, number, number]>;
  n: [number, number, number] | null;
  uv: Array<[number, number]> | null;
  group: string;
}

function finish(tris: RawTri[], format: string, options: ImportOptions): ImportedMesh {
  if (tris.length === 0) throw new Error(`${format} contained no triangles.`);
  if (tris.length > 400_000) {
    throw new Error(
      `${format} has ${tris.length.toLocaleString()} triangles. Decimate under 400k before import — Arma visual LODs should be far smaller.`,
    );
  }
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) {
    for (const p of t.p) {
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a]!, p[a]!);
        max[a] = Math.max(max[a]!, p[a]!);
      }
    }
  }
  const size = [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!];
  const longest = Math.max(...size);
  const { scale, guess } = chooseScale(longest, options.units);
  const notes: string[] = [];
  if (options.upAxis === "z") notes.push("Remapped Z-up to Arma Y-up (X right, Y up, Z forward).");
  notes.push(
    scale === 1
      ? `Kept source units as metres (${guess}).`
      : `Scaled by ${scale} (${guess}) so the longest axis is ${(longest * scale).toFixed(3)} m.`,
  );
  if (tris.length > 40_000) {
    notes.push(
      `${tris.length.toLocaleString()} triangles is heavy for Arma. Forge still builds one resolution LOD — decimate 2.0 / 4.0 / 6.0 in Blender before shipping.`,
    );
  }

  const groups = new Set<string>();
  type Acc = {
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
    u: number;
    v: number;
    nn: number;
  };
  const weld = new Map<string, number>();
  const acc: Acc[] = [];
  const indices: number[] = [];
  const groupOf: string[] = [];

  const q = longest > 0 ? Math.max(longest * 1e-6, 1e-7) : 1e-6;

  for (const tri of tris) {
    const group = sanitizeName(tri.group) || "camo";
    groups.add(group);
    const faceN = tri.n ?? faceNormal(tri.p[0]!, tri.p[1]!, tri.p[2]!);
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const src = tri.p[i]!;
      const mapped = mapPoint(src, options.upAxis, scale);
      const nMapped = mapDir(tri.n ?? faceN, options.upAxis);
      const uv = tri.uv?.[i] ?? planarUv(mapped, nMapped);
      const key = [
        Math.round(mapped[0] / q),
        Math.round(mapped[1] / q),
        Math.round(mapped[2] / q),
        Math.round(uv[0] * 10000),
        Math.round(uv[1] * 10000),
      ].join(",");
      let id = weld.get(key);
      if (id === undefined) {
        id = acc.length;
        weld.set(key, id);
        acc.push({
          x: mapped[0],
          y: mapped[1],
          z: mapped[2],
          nx: 0,
          ny: 0,
          nz: 0,
          u: uv[0],
          v: uv[1],
          nn: 0,
        });
      }
      const a = acc[id]!;
      a.nx += nMapped[0];
      a.ny += nMapped[1];
      a.nz += nMapped[2];
      a.nn++;
      ids.push(id);
    }
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;
    indices.push(ids[0]!, ids[1]!, ids[2]!);
    groupOf.push(group);
  }

  if (indices.length === 0) throw new Error(`${format} collapsed to zero faces after welding.`);

  const positions = new Float32Array(acc.length * 3);
  const normals = new Float32Array(acc.length * 3);
  const uvs = new Float32Array(acc.length * 2);
  for (let i = 0; i < acc.length; i++) {
    const a = acc[i]!;
    positions[i * 3] = a.x;
    positions[i * 3 + 1] = a.y;
    positions[i * 3 + 2] = a.z;
    const len = Math.hypot(a.nx, a.ny, a.nz) || 1;
    normals[i * 3] = a.nx / len;
    normals[i * 3 + 1] = a.ny / len;
    normals[i * 3 + 2] = a.nz / len;
    uvs[i * 2] = a.u;
    uvs[i * 2 + 1] = a.v;
  }

  return {
    format,
    triangles: indices.length / 3,
    groups: [...groups],
    positions,
    normals,
    uvs,
    indices: Uint32Array.from(indices),
    groupOf,
    scaleApplied: scale,
    unitGuess: guess,
    notes,
  };
}

function chooseScale(longest: number, units: ImportUnits) {
  if (units === "m") return { scale: 1, guess: "metres" };
  if (units === "cm") return { scale: 0.01, guess: "centimetres" };
  if (units === "mm") return { scale: 0.001, guess: "millimetres" };
  if (units === "in") return { scale: 0.0254, guess: "inches" };
  if (longest > 200) return { scale: 0.001, guess: "auto: looked like millimetres" };
  if (longest > 8) return { scale: 0.01, guess: "auto: looked like centimetres" };
  return { scale: 1, guess: "auto: looked like metres" };
}

function mapPoint(p: [number, number, number], up: UpAxis, scale: number): [number, number, number] {
  if (up === "z") return [p[0] * scale, p[2] * scale, -p[1] * scale];
  return [p[0] * scale, p[1] * scale, p[2] * scale];
}

function mapDir(n: [number, number, number], up: UpAxis): [number, number, number] {
  if (up === "z") return [n[0], n[2], -n[1]];
  return n;
}

function planarUv(p: [number, number, number], n: [number, number, number]): [number, number] {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ay >= ax && ay >= az) return [p[0], p[2]];
  if (ax >= az) return [p[2], p[1]];
  return [p[0], p[1]];
}

function faceNormal(
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
): [number, number, number] {
  const e1x = b[0] - a[0],
    e1y = b[1] - a[1],
    e1z = b[2] - a[2];
  const e2x = c[0] - a[0],
    e2y = c[1] - a[1],
    e2z = c[2] - a[2];
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function sanitizeName(name: string) {
  const cleaned = name.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return "camo";
  if (/^[0-9]/.test(cleaned)) return `sel_${cleaned}`;
  return cleaned.slice(0, 63);
}

function decodeText(buffer: ArrayBuffer) {
  return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
}

function parseStl(buffer: ArrayBuffer): RawTri[] {
  if (buffer.byteLength >= 84) {
    const dv = new DataView(buffer);
    const count = dv.getUint32(80, true);
    if (count > 0 && count < 50_000_000 && 84 + count * 50 === buffer.byteLength) {
      const tris: RawTri[] = [];
      let o = 84;
      for (let i = 0; i < count; i++) {
        const n: [number, number, number] = [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)];
        const p: Array<[number, number, number]> = [];
        for (let v = 0; v < 3; v++) {
          const b = o + 12 + v * 12;
          p.push([dv.getFloat32(b, true), dv.getFloat32(b + 4, true), dv.getFloat32(b + 8, true)]);
        }
        tris.push({ p, n: Math.hypot(...n) > 0 ? n : null, uv: null, group: "camo" });
        o += 50;
      }
      return tris;
    }
  }
  return parseAsciiStl(decodeText(buffer));
}

function parseAsciiStl(text: string): RawTri[] {
  const tris: RawTri[] = [];
  const lines = text.split(/\r?\n/);
  let n: [number, number, number] | null = null;
  let p: Array<[number, number, number]> = [];
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("facet normal")) {
      const parts = t.split(/\s+/);
      n = [Number(parts[2]), Number(parts[3]), Number(parts[4])];
      p = [];
    } else if (t.startsWith("vertex")) {
      const parts = t.split(/\s+/);
      p.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (t.startsWith("endfacet") && p.length >= 3) {
      tris.push({ p: p.slice(0, 3), n, uv: null, group: "camo" });
    }
  }
  return tris;
}

function parseObj(text: string): RawTri[] {
  const verts: Array<[number, number, number]> = [];
  const norms: Array<[number, number, number]> = [];
  const uvs: Array<[number, number]> = [];
  const tris: RawTri[] = [];
  let group = "camo";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === "v") verts.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    else if (tag === "vn") norms.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    else if (tag === "vt") uvs.push([Number(parts[1]), Number(parts[2]) || 0]);
    else if (tag === "o" || tag === "g") group = parts.slice(1).join("_") || group;
    else if (tag === "f") {
      const corners = parts.slice(1).map((tok) => parseObjCorner(tok, verts.length, norms.length, uvs.length));
      for (let i = 1; i < corners.length - 1; i++) {
        const tri = [corners[0]!, corners[i]!, corners[i + 1]!];
        const p = tri.map((c) => verts[c.v]!);
        if (p.some((x) => !x)) continue;
        const n = tri[0]!.n >= 0 ? norms[tri[0]!.n]! : null;
        const uv = tri.every((c) => c.t >= 0) ? tri.map((c) => uvs[c.t]!) : null;
        tris.push({ p, n, uv, group });
      }
    }
  }
  return tris;
}

function parseObjCorner(tok: string, nv: number, nn: number, nt: number) {
  const [vs, ts, ns] = tok.split("/");
  return {
    v: resolveIndex(Number(vs), nv),
    t: ts ? resolveIndex(Number(ts), nt) : -1,
    n: ns ? resolveIndex(Number(ns), nn) : -1,
  };
}

function resolveIndex(i: number, len: number) {
  if (!Number.isFinite(i) || i === 0) return -1;
  return i > 0 ? i - 1 : len + i;
}

function parseOff(text: string): RawTri[] {
  const tokens = text
    .split(/\s+/)
    .filter((t) => t && !t.startsWith("#"));
  let i = 0;
  if (tokens[0]?.toUpperCase() === "OFF") i = 1;
  else if (tokens[0]?.toUpperCase().includes("OFF")) i = 1;
  const nv = Number(tokens[i++]);
  const nf = Number(tokens[i++]);
  i++;
  const verts: Array<[number, number, number]> = [];
  for (let v = 0; v < nv; v++) {
    verts.push([Number(tokens[i++]), Number(tokens[i++]), Number(tokens[i++])]);
  }
  const tris: RawTri[] = [];
  for (let f = 0; f < nf; f++) {
    const n = Number(tokens[i++]);
    const ids: number[] = [];
    for (let k = 0; k < n; k++) ids.push(Number(tokens[i++]));
    for (let k = 1; k < ids.length - 1; k++) {
      const p = [verts[ids[0]!]!, verts[ids[k]!]!, verts[ids[k + 1]!]!];
      if (p.some((x) => !x)) continue;
      tris.push({ p, n: null, uv: null, group: "camo" });
    }
  }
  return tris;
}

function parsePly(buffer: ArrayBuffer): RawTri[] {
  const bytes = new Uint8Array(buffer);
  const headEnd = findHeaderEnd(bytes);
  if (headEnd < 0) throw new Error("PLY header is missing end_header.");
  const header = new TextDecoder().decode(bytes.subarray(0, headEnd));
  const lines = header.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines[0]?.toLowerCase().startsWith("ply")) throw new Error("Not a PLY file.");
  const format = lines.find((l) => l.startsWith("format "))?.split(/\s+/)[1] ?? "ascii";
  type Prop = { name: string; type: string };
  const elements: Array<{ name: string; count: number; props: Prop[] }> = [];
  let current: { name: string; count: number; props: Prop[] } | null = null;
  for (const line of lines) {
    if (line.startsWith("element ")) {
      const [, name, count] = line.split(/\s+/);
      current = { name: name!, count: Number(count), props: [] };
      elements.push(current);
    } else if (line.startsWith("property ") && current) {
      const parts = line.split(/\s+/);
      if (parts[1] === "list") current.props.push({ name: parts[4]!, type: `list ${parts[2]} ${parts[3]}` });
      else current.props.push({ name: parts[2]!, type: parts[1]! });
    }
  }
  const vertEl = elements.find((e) => e.name === "vertex");
  const faceEl = elements.find((e) => e.name === "face");
  if (!vertEl || !faceEl) throw new Error("PLY needs vertex and face elements.");

  if (format === "ascii") {
    const body = new TextDecoder().decode(bytes.subarray(headerEndOffset(bytes)));
    const tok = body.trim().split(/\s+/);
    return plyFromTokens(tok, vertEl, faceEl);
  }
  if (format !== "binary_little_endian") throw new Error(`PLY format “${format}” is not supported. Use ASCII or binary little-endian.`);
  return plyFromBinary(bytes.subarray(headerEndOffset(bytes)), vertEl, faceEl);
}

function headerEndOffset(bytes: Uint8Array) {
  const end = findHeaderEnd(bytes);
  const slice = bytes.subarray(0, end);
  const text = new TextDecoder().decode(slice);
  return text.endsWith("\n") ? end : end;
}

function findHeaderEnd(bytes: Uint8Array) {
  const marker = "end_header";
  for (let i = 0; i < bytes.length - marker.length; i++) {
    let ok = true;
    for (let j = 0; j < marker.length; j++) {
      if (bytes[i + j] !== marker.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let k = i + marker.length;
    if (bytes[k] === 13) k++;
    if (bytes[k] === 10) k++;
    return k;
  }
  return -1;
}

function plyFromTokens(
  tok: string[],
  vertEl: { count: number; props: { name: string; type: string }[] },
  faceEl: { count: number; props: { name: string; type: string }[] },
): RawTri[] {
  let i = 0;
  const stride = vertEl.props.length;
  const ix = propIndex(vertEl.props, "x");
  const iy = propIndex(vertEl.props, "y");
  const iz = propIndex(vertEl.props, "z");
  const verts: Array<[number, number, number]> = [];
  for (let v = 0; v < vertEl.count; v++) {
    const base = i;
    verts.push([Number(tok[base + ix]), Number(tok[base + iy]), Number(tok[base + iz])]);
    i += stride;
  }
  const tris: RawTri[] = [];
  const listProp = faceEl.props.findIndex((p) => p.type.startsWith("list"));
  for (let f = 0; f < faceEl.count; f++) {
    let n = 0;
    const ids: number[] = [];
    for (let p = 0; p < faceEl.props.length; p++) {
      if (p === listProp) {
        n = Number(tok[i++]);
        for (let k = 0; k < n; k++) ids.push(Number(tok[i++]));
      } else i++;
    }
    for (let k = 1; k < ids.length - 1; k++) {
      const poly = [verts[ids[0]!]!, verts[ids[k]!]!, verts[ids[k + 1]!]!];
      if (poly.some((x) => !x)) continue;
      tris.push({ p: poly, n: null, uv: null, group: "camo" });
    }
  }
  return tris;
}

function propIndex(props: { name: string }[], name: string) {
  const i = props.findIndex((p) => p.name === name);
  if (i < 0) throw new Error(`PLY vertex is missing “${name}”.`);
  return i;
}

const PLY_SIZE: Record<string, number> = {
  char: 1,
  uchar: 1,
  int8: 1,
  uint8: 1,
  short: 2,
  ushort: 2,
  int16: 2,
  uint16: 2,
  int: 4,
  uint: 4,
  int32: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function plyFromBinary(
  body: Uint8Array,
  vertEl: { count: number; props: { name: string; type: string }[] },
  faceEl: { count: number; props: { name: string; type: string }[] },
): RawTri[] {
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let o = 0;
  const ix = propIndex(vertEl.props, "x");
  const iy = propIndex(vertEl.props, "y");
  const iz = propIndex(vertEl.props, "z");
  const verts: Array<[number, number, number]> = [];
  for (let v = 0; v < vertEl.count; v++) {
    const vals: number[] = [];
    for (const prop of vertEl.props) {
      vals.push(readPlyScalar(dv, o, prop.type));
      o += PLY_SIZE[prop.type] ?? 4;
    }
    verts.push([vals[ix]!, vals[iy]!, vals[iz]!]);
  }
  const tris: RawTri[] = [];
  for (let f = 0; f < faceEl.count; f++) {
    for (const prop of faceEl.props) {
      if (!prop.type.startsWith("list")) {
        o += PLY_SIZE[prop.type] ?? 4;
        continue;
      }
      const [, countType, indexType] = prop.type.split(" ");
      const n = readPlyScalar(dv, o, countType!);
      o += PLY_SIZE[countType!] ?? 1;
      const ids: number[] = [];
      const isz = PLY_SIZE[indexType!] ?? 4;
      for (let k = 0; k < n; k++) {
        ids.push(readPlyScalar(dv, o, indexType!));
        o += isz;
      }
      for (let k = 1; k < ids.length - 1; k++) {
        const poly = [verts[ids[0]!]!, verts[ids[k]!]!, verts[ids[k + 1]!]!];
        if (poly.some((x) => !x)) continue;
        tris.push({ p: poly, n: null, uv: null, group: "camo" });
      }
    }
  }
  return tris;
}

function readPlyScalar(dv: DataView, o: number, type: string) {
  switch (type) {
    case "char":
    case "int8":
      return dv.getInt8(o);
    case "uchar":
    case "uint8":
      return dv.getUint8(o);
    case "short":
    case "int16":
      return dv.getInt16(o, true);
    case "ushort":
    case "uint16":
      return dv.getUint16(o, true);
    case "int":
    case "int32":
      return dv.getInt32(o, true);
    case "uint":
    case "uint32":
      return dv.getUint32(o, true);
    case "double":
    case "float64":
      return dv.getFloat64(o, true);
    default:
      return dv.getFloat32(o, true);
  }
}

function parseGltf(buffer: ArrayBuffer, binary: boolean): RawTri[] {
  let json: GltfDoc | null = null;
  let bin: Uint8Array | null = null;
  if (binary) {
    const dv = new DataView(buffer);
    const magic = dv.getUint32(0, true);
    if (magic !== 0x46546c67) throw new Error("Not a GLB file.");
    let o = 12;
    const len = dv.getUint32(8, true);
    while (o + 8 <= len && o + 8 <= buffer.byteLength) {
      const chunkLen = dv.getUint32(o, true);
      const chunkType = dv.getUint32(o + 4, true);
      const start = o + 8;
      const chunk = new Uint8Array(buffer, start, chunkLen);
      if (chunkType === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk)) as GltfDoc;
      else if (chunkType === 0x004e4942) bin = chunk;
      o = start + chunkLen;
    }
  } else {
    json = JSON.parse(decodeText(buffer)) as GltfDoc;
  }
  if (!json) throw new Error("glTF JSON chunk missing.");
  const buffers = (json.buffers ?? []).map((b, i) => {
    if (i === 0 && bin) return bin;
    if (b.uri?.startsWith("data:")) {
      const comma = b.uri.indexOf(",");
      const b64 = b.uri.slice(comma + 1);
      const raw = atob(b64);
      const out = new Uint8Array(raw.length);
      for (let k = 0; k < raw.length; k++) out[k] = raw.charCodeAt(k);
      return out;
    }
    throw new Error("This glTF points at an external .bin. Export a GLB or embed the buffer.");
  });
  const tris: RawTri[] = [];
  const meshes = json.meshes ?? [];
  meshes.forEach((mesh, mi) => {
    const meshName = mesh.name || `mesh_${mi}`;
    for (const prim of mesh.primitives ?? []) {
      if (prim.mode !== undefined && prim.mode !== 4) continue;
      const posAcc = json.accessors?.[prim.attributes?.POSITION ?? -1];
      if (!posAcc) continue;
      const positions = readAccessorVec(json, buffers, posAcc, 3);
      const nAcc = prim.attributes?.NORMAL !== undefined ? json.accessors?.[prim.attributes.NORMAL] : undefined;
      const normals = nAcc ? readAccessorVec(json, buffers, nAcc, 3) : null;
      const tAcc = prim.attributes?.TEXCOORD_0 !== undefined ? json.accessors?.[prim.attributes.TEXCOORD_0] : undefined;
      const tex = tAcc ? readAccessorVec(json, buffers, tAcc, 2) : null;
      const idxAcc = prim.indices !== undefined ? json.accessors?.[prim.indices] : undefined;
      const indices = idxAcc ? readAccessorScalar(json, buffers, idxAcc) : positions.map((_, i) => i);
      const mat = json.materials?.[prim.material ?? -1]?.name;
      const group = sanitizeName(mat || meshName);
      for (let i = 0; i + 2 < indices.length; i += 3) {
        const ids = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
        const p = ids.map((id) => {
          const row = positions[id];
          return (row ? [row[0]!, row[1]!, row[2]!] : [0, 0, 0]) as [number, number, number];
        });
        const n = normals?.[ids[0]!] ?? null;
        const uv = tex ? ids.map((id) => [tex[id]?.[0] ?? 0, tex[id]?.[1] ?? 0] as [number, number]) : null;
        tris.push({
          p,
          n: n ? ([n[0]!, n[1]!, n[2]!] as [number, number, number]) : null,
          uv,
          group,
        });
      }
    }
  });
  return tris;
}

interface GltfDoc {
  buffers?: Array<{ uri?: string; byteLength?: number }>;
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: { POSITION?: number; NORMAL?: number; TEXCOORD_0?: number };
      indices?: number;
      material?: number;
      mode?: number;
    }>;
  }>;
  materials?: Array<{ name?: string }>;
}

function readAccessorVec(doc: GltfDoc, buffers: Uint8Array[], acc: NonNullable<GltfDoc["accessors"]>[number], comps: number) {
  const scalars = readRaw(doc, buffers, acc);
  const out: number[][] = [];
  for (let i = 0; i < acc.count; i++) out.push(scalars.slice(i * comps, i * comps + comps));
  return out;
}

function readAccessorScalar(doc: GltfDoc, buffers: Uint8Array[], acc: NonNullable<GltfDoc["accessors"]>[number]) {
  return readRaw(doc, buffers, acc);
}

function readRaw(doc: GltfDoc, buffers: Uint8Array[], acc: NonNullable<GltfDoc["accessors"]>[number]) {
  const comps = acc.type === "SCALAR" ? 1 : acc.type === "VEC2" ? 2 : acc.type === "VEC3" ? 3 : acc.type === "VEC4" ? 4 : 1;
  const view = doc.bufferViews?.[acc.bufferView ?? -1];
  if (!view) throw new Error("glTF accessor is missing a bufferView.");
  const buf = buffers[view.buffer];
  if (!buf) throw new Error("glTF buffer missing.");
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ?? comps * componentBytes(acc.componentType);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: number[] = [];
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) {
      out.push(readComponent(dv, start + i * stride + c * componentBytes(acc.componentType), acc.componentType));
    }
  }
  return out;
}

function componentBytes(type: number) {
  if (type === 5120 || type === 5121) return 1;
  if (type === 5122 || type === 5123) return 2;
  return 4;
}

function readComponent(dv: DataView, o: number, type: number) {
  switch (type) {
    case 5120:
      return dv.getInt8(o);
    case 5121:
      return dv.getUint8(o);
    case 5122:
      return dv.getInt16(o, true);
    case 5123:
      return dv.getUint16(o, true);
    case 5125:
      return dv.getUint32(o, true);
    default:
      return dv.getFloat32(o, true);
  }
}

export function meshToP3d(mesh: ImportedMesh, filename: string): P3dModel {
  const points: Point[] = [];
  const normals: Array<[number, number, number]> = [];
  const n = mesh.positions.length / 3;
  for (let i = 0; i < n; i++) {
    points.push({
      x: mesh.positions[i * 3]!,
      y: mesh.positions[i * 3 + 1]!,
      z: mesh.positions[i * 3 + 2]!,
      flags: 0,
    });
    normals.push([mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!]);
  }
  const faces: Face[] = [];
  const triCount = mesh.indices.length / 3;
  for (let t = 0; t < triCount; t++) {
    const ids = [mesh.indices[t * 3]!, mesh.indices[t * 3 + 1]!, mesh.indices[t * 3 + 2]!];
    faces.push({
      flags: 0,
      texture: "",
      material: "",
      verts: ids.map((id) => ({
        point: id,
        normal: id,
        u: mesh.uvs[id * 2]!,
        v: mesh.uvs[id * 2 + 1]!,
      })),
    });
  }

  const byGroup = new Map<string, number[]>();
  mesh.groupOf.forEach((g, i) => {
    const list = byGroup.get(g) ?? [];
    list.push(i);
    byGroup.set(g, list);
  });
  if (!byGroup.has("camo")) {
    byGroup.set(
      "camo",
      faces.map((_, i) => i),
    );
  }

  const tags: Tag[] = [
    { active: 1, name: "#UVSet#", data: uvSet(faces) },
    { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
    { active: 1, name: "#Property#", data: makePropertyData("lodnoshadow", "1") },
  ];
  for (const [name, faceIds] of byGroup) {
    const pointMask = new Uint8Array(points.length);
    const faceMask = new Uint8Array(faces.length);
    for (const fi of faceIds) {
      faceMask[fi] = 1;
      const face = faces[fi];
      if (!face) continue;
      for (const v of face.verts) pointMask[v.point] = 1;
    }
    tags.push({ active: 1, name, data: makeSelectionData(pointMask, faceMask) });
  }
  tags.push({ active: 1, name: "#EndOfFile#", data: new Uint8Array() });

  const lod: Lod = {
    major: 28,
    minor: 256,
    flags: 0,
    points,
    normals,
    faces,
    tags,
    resolution: 1,
  };
  const base = filename.replace(/\.[^.]+$/, "") || "import";
  return { version: 257, lods: [lod], filename: `${base}.p3d` };
}

function uvSet(faces: Face[]) {
  let count = 0;
  for (const f of faces) count += f.verts.length;
  const d = new Uint8Array(4 + count * 8);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, 0, true);
  let o = 4;
  for (const f of faces) {
    for (const v of f.verts) {
      dv.setFloat32(o, v.u, true);
      dv.setFloat32(o + 4, v.v, true);
      o += 8;
    }
  }
  return d;
}

/** A small rifle-shaped STL (millimetres) so the importer can be tried with no file. */
export function demoRifleStl(): ArrayBuffer {
  const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [];
  const box = (
    min: [number, number, number],
    max: [number, number, number],
  ) => {
    const c = [
      [min[0], min[1], min[2]],
      [max[0], min[1], min[2]],
      [max[0], max[1], min[2]],
      [min[0], max[1], min[2]],
      [min[0], min[1], max[2]],
      [max[0], min[1], max[2]],
      [max[0], max[1], max[2]],
      [min[0], max[1], max[2]],
    ] as [number, number, number][];
    const quads = [
      [0, 1, 2, 3],
      [4, 7, 6, 5],
      [0, 4, 5, 1],
      [3, 2, 6, 7],
      [0, 3, 7, 4],
      [1, 5, 6, 2],
    ];
    for (const q of quads) {
      tris.push([c[q[0]!]!, c[q[1]!]!, c[q[2]!]!]);
      tris.push([c[q[0]!]!, c[q[2]!]!, c[q[3]!]!]);
    }
  };
  box([-15, -20, -40], [15, 25, 420]);
  box([-18, -30, -380], [18, 40, -40]);
  box([-14, -95, -120], [14, -20, -40]);
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  const head = "Config Forge demo rifle";
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, tris.length, true);
  let o = 84;
  for (const t of tris) {
    dv.setFloat32(o, 0, true);
    dv.setFloat32(o + 4, 1, true);
    dv.setFloat32(o + 8, 0, true);
    for (let v = 0; v < 3; v++) {
      dv.setFloat32(o + 12 + v * 12, t[v]![0], true);
      dv.setFloat32(o + 16 + v * 12, t[v]![1], true);
      dv.setFloat32(o + 20 + v * 12, t[v]![2], true);
    }
    o += 50;
  }
  return buf;
}
