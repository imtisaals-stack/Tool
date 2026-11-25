import { generateAddonFiles } from "./configs";
import {
  bboxOf,
  cloneModel,
  firstVisualLod,
  isJunkPropertyKey,
  lodKind,
  makePropertyData,
  makeSelectionData,
  namedSelectionsOf,
  propertyTags,
} from "./lod";
import { LOD_RES } from "./lod";
import { familyOf } from "./templates";
import type {
  Face,
  ForgeOptions,
  ForgeResult,
  Lod,
  P3dModel,
  Point,
  Tag,
} from "./types";

const DEFAULT_OPTIONS: ForgeOptions = {
  template: "weapon",
  className: "",
  displayName: "",
  prefix: "forge",
  author: "",
  massKg: 3.2,
  magazineName: "",
  ammoName: "",
  addMissingMemory: true,
  addGeometry: true,
  addFireGeometry: true,
  addViewGeometry: true,
  addShadowVolume: true,
  addLandContact: false,
  cleanProperties: true,
  dropEmptySelections: true,
  dropDuplicateLods: true,
  generateConfigs: true,
};

export function defaultForgeOptions(filename: string): ForgeOptions {
  const base = filename.replace(/\.[^.]+$/, "").replace(/_mlod$/i, "");
  const className = sanitizeClass(base);
  const mag = `${className}_mag`;
  return {
    ...DEFAULT_OPTIONS,
    className,
    displayName: prettify(base),
    prefix: className.split("_")[0] || "forge",
    magazineName: mag,
    ammoName: `${className}_ammo`,
  };
}

export function forgeP3d(input: P3dModel, partial: Partial<ForgeOptions> = {}): ForgeResult {
  const options: ForgeOptions = { ...defaultForgeOptions(input.filename), ...partial };
  const model = cloneModel(input);
  const log: string[] = [];
  const family = familyOf(options.template);

  if (options.dropDuplicateLods) dropDuplicateLods(model, log);
  if (options.dropEmptySelections) dropEmptySelections(model, log);
  if (options.cleanProperties) cleanProperties(model, log, family);

  if (options.addMissingMemory) {
    if (family === "weapon" || family === "accessory") ensureWeaponMemory(model, log);
    else if (family === "vehicle") ensureVehicleMemory(model, log);
    else if (family === "static") ensureStaticMemory(model, log);
    else if (family === "magazine") ensureGenericMemory(model, log);
  }

  if (options.addGeometry) ensureGeometryFamily(model, log, options.massKg, LOD_RES.geometry, "Geometry");
  if (options.addFireGeometry && (family === "weapon" || family === "vehicle")) {
    copyOrBuildHull(model, log, LOD_RES.fireGeometry, "Fire Geometry", false);
  }
  if (options.addViewGeometry) {
    copyOrBuildHull(model, log, LOD_RES.viewGeometry, "View Geometry", false);
  }
  if (options.addShadowVolume) ensureShadow(model, log);
  if (options.addLandContact || family === "static" || family === "vehicle") {
    ensureLandContact(model, log);
  }

  const files = options.generateConfigs ? generateAddonFiles(model, options) : [];
  if (options.generateConfigs) {
    log.push(`Packed ${files.length} addon files (config.cpp, model.cfg, $PBOPREFIX$, P3D).`);
  }

  return { model, log, files };
}

function sanitizeClass(name: string) {
  const cleaned = name.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return "Weapon_F";
  if (/^[0-9]/.test(cleaned)) return `W_${cleaned}`;
  return cleaned;
}

function prettify(name: string) {
  return name.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function dropDuplicateLods(model: P3dModel, log: string[]) {
  const best = new Map<string, number>();
  model.lods.forEach((lod, i) => {
    const key = lod.resolution.toExponential(8);
    const prev = best.get(key);
    if (prev === undefined || lod.points.length > (model.lods[prev]?.points.length ?? 0)) {
      best.set(key, i);
    }
  });
  const keep = new Set(best.values());
  if (keep.size === model.lods.length) return;
  const dropped = model.lods.length - keep.size;
  model.lods = model.lods.filter((_, i) => keep.has(i));
  log.push(`Removed ${dropped} duplicate LOD(s) that shared a resolution.`);
}

function dropEmptySelections(model: P3dModel, log: string[]) {
  let n = 0;
  for (const lod of model.lods) {
    const npts = lod.points.length;
    const nfac = lod.faces.length;
    lod.tags = lod.tags.filter((tag) => {
      if (tag.name.startsWith("#")) return true;
      if (tag.data.length !== npts + nfac) return true;
      for (let i = 0; i < tag.data.length; i++) if (tag.data[i]) return true;
      n++;
      return false;
    });
  }
  if (n) log.push(`Dropped ${n} empty named selection(s).`);
}

function cleanProperties(
  model: P3dModel,
  log: string[],
  family: ReturnType<typeof familyOf>,
) {
  let removed = 0;
  for (const lod of model.lods) {
    const kind = lodKind(lod);
    const next: Tag[] = [];
    const seen = new Set<string>();
    for (const tag of lod.tags) {
      if (tag.name !== "#Property#") {
        next.push(tag);
        continue;
      }
      const parsed = propertyTags({ ...lod, tags: [tag] })[0];
      const key = parsed?.key ?? "";
      const norm = key.trim().toLowerCase();
      if (isJunkPropertyKey(key) || seen.has(norm)) {
        removed++;
        continue;
      }
      seen.add(norm);
      next.push({
        active: 1,
        name: "#Property#",
        data: makePropertyData(norm, parsed?.value ?? ""),
      });
    }
    const want: Array<[string, string]> = [["autocenter", "0"]];
    if (kind === "resolution" || kind === "view-pilot") {
      want.push(["lodnoshadow", "1"], ["forcenotalpha", "1"]);
    }
    if (family === "weapon" && kind === "resolution") want.push(["class", "weapon"]);
    if (family === "vehicle" && kind === "resolution") want.push(["class", "vehicle"]);
    for (const [k, v] of want) {
      if (!seen.has(k)) {
        const eof = next.findIndex((t) => t.name === "#EndOfFile#");
        const tag = { active: 1, name: "#Property#", data: makePropertyData(k, v) };
        if (eof >= 0) next.splice(eof, 0, tag);
        else next.push(tag);
        seen.add(k);
      }
    }
    lod.tags = next;
  }
  if (removed) log.push(`Stripped ${removed} junk/duplicate named properties.`);
  log.push("Forced autocenter=0 on remaining LODs.");
}

interface Axes {
  barrel: 0 | 1 | 2;
  up: 0 | 1 | 2;
  side: 0 | 1 | 2;
  muzzleSign: 1 | -1;
  origin: [number, number, number];
  size: [number, number, number];
}

function inferAxes(model: P3dModel): Axes {
  const vis = firstVisualLod(model.lods)!;
  const box = bboxOf(vis.points, vis.points.length > 32 ? 0.02 : 0);
  const dims: Array<[0 | 1 | 2, number]> = [
    [0, box.size[0]],
    [1, box.size[1]],
    [2, box.size[2]],
  ];
  dims.sort((a, b) => b[1] - a[1]);
  const barrel = dims[0]![0];
  const up = dims[1]![0];
  const side = dims[2]![0];

  const cx = [0, 0, 0];
  for (const p of vis.points) {
    cx[0] += p.x;
    cx[1] += p.y;
    cx[2] += p.z;
  }
  const n = vis.points.length || 1;
  cx[0] /= n;
  cx[1] /= n;
  cx[2] /= n;
  const minB = box.min[barrel];
  const maxB = box.max[barrel];
  const muzzleSign: 1 | -1 = Math.abs(minB - cx[barrel]) > Math.abs(maxB - cx[barrel]) ? -1 : 1;
  return { barrel, up, side, muzzleSign, origin: box.center, size: box.size };
}

function coord(origin: number[], size: number[], axes: Axes, b: number, u: number, s: number): Point {
  const p = [0, 0, 0];
  p[axes.barrel] = origin[axes.barrel]! + axes.muzzleSign * b * (size[axes.barrel]! / 2);
  p[axes.up] = origin[axes.up]! + u * (size[axes.up]! / 2);
  p[axes.side] = origin[axes.side]! + s * (size[axes.side]! / 2);
  return { x: p[0]!, y: p[1]!, z: p[2]!, flags: 0 };
}

function selectionCentroid(lod: Lod, name: string): Point | null {
  const sel = namedSelectionsOf(lod).find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!sel || sel.pointCount === 0) return null;
  let x = 0,
    y = 0,
    z = 0,
    n = 0;
  for (let i = 0; i < sel.points.length; i++) {
    if (!sel.points[i]) continue;
    const p = lod.points[i];
    if (!p) continue;
    x += p.x;
    y += p.y;
    z += p.z;
    n++;
  }
  if (!n) return null;
  return { x: x / n, y: y / n, z: z / n, flags: 0 };
}

function ensureWeaponMemory(model: P3dModel, log: string[]) {
  const vis = firstVisualLod(model.lods);
  if (!vis) return;
  const axes = inferAxes(model);
  const existing = model.lods.find((l) => lodKind(l) === "memory");
  const have = new Set(existing ? namedSelectionsOf(existing).map((s) => s.name.toLowerCase()) : []);

  const bolt = selectionCentroid(vis, "bolt");
  const trigger = selectionCentroid(vis, "trigger");
  const mag = selectionCentroid(vis, "magazine") ?? selectionCentroid(vis, "fg");
  const rear = selectionCentroid(vis, "rearsight") ?? selectionCentroid(vis, "peepsight");
  const front = selectionCentroid(vis, "frontsight");
  const muzzleBrake = selectionCentroid(vis, "muzzlebrake");
  const safety = selectionCentroid(vis, "safety");
  const stock = selectionCentroid(vis, "stock");
  const gas = selectionCentroid(vis, "gasblock") ?? selectionCentroid(vis, "gas");
  const magrel = selectionCentroid(vis, "magrelease");
  const boltcatch = selectionCentroid(vis, "boltcatch");

  const muzzle = muzzleBrake ? { ...muzzleBrake } : coord(axes.origin, axes.size, axes, 1, 0.15, 0);
  const chamber = coord(axes.origin, axes.size, axes, -0.15, 0.15, 0);
  const eyePt = rear
    ? { x: rear.x, y: rear.y + 0.012, z: rear.z, flags: 0 }
    : coord(axes.origin, axes.size, axes, -0.55, 0.85, 0);
  const look = front
    ? { x: front.x, y: front.y + 0.01, z: front.z, flags: 0 }
    : coord(axes.origin, axes.size, axes, 0.7, 0.85, 0);

  type Spec = { name: string; points: Point[] };
  const specs: Spec[] = [
    { name: "usti hlavne", points: [muzzle] },
    { name: "konec hlavne", points: [chamber] },
    { name: "nabojnicestart", points: [coord(axes.origin, axes.size, axes, -0.05, 0.2, 0.55)] },
    { name: "nabojniceend", points: [coord(axes.origin, axes.size, axes, 0.05, 0.55, 1.4)] },
    { name: "eye", points: [eyePt] },
    { name: "eye_look", points: [look] },
    {
      name: "bolt_axis",
      points: bolt
        ? [offsetAlong(bolt, axes, -0.04, 0, 0), offsetAlong(bolt, axes, 0.04, 0, 0)]
        : [coord(axes.origin, axes.size, axes, -0.1, 0.2, 0), coord(axes.origin, axes.size, axes, 0.05, 0.2, 0)],
    },
    {
      name: "trigger_axis",
      points: trigger
        ? [offsetAlong(trigger, axes, 0, 0, -0.01), offsetAlong(trigger, axes, 0, 0, 0.01)]
        : [
            coord(axes.origin, axes.size, axes, -0.25, -0.15, -0.2),
            coord(axes.origin, axes.size, axes, -0.25, -0.15, 0.2),
          ],
    },
    {
      name: "magazine_axis",
      points: mag
        ? [offsetAlong(mag, axes, 0, 0.05, 0), offsetAlong(mag, axes, 0, -0.08, 0)]
        : [coord(axes.origin, axes.size, axes, -0.2, 0.1, 0), coord(axes.origin, axes.size, axes, -0.2, -0.7, 0)],
    },
    {
      name: "rearsight_axis",
      points: rear
        ? [offsetAlong(rear, axes, 0, 0, -0.01), offsetAlong(rear, axes, 0, 0, 0.01)]
        : [
            coord(axes.origin, axes.size, axes, -0.4, 0.7, -0.15),
            coord(axes.origin, axes.size, axes, -0.4, 0.7, 0.15),
          ],
    },
    {
      name: "frontsight_axis",
      points: front
        ? [offsetAlong(front, axes, 0, 0, -0.01), offsetAlong(front, axes, 0, 0, 0.01)]
        : [
            coord(axes.origin, axes.size, axes, 0.75, 0.7, -0.15),
            coord(axes.origin, axes.size, axes, 0.75, 0.7, 0.15),
          ],
    },
    {
      name: "safety_axis",
      points: safety
        ? [offsetAlong(safety, axes, 0, 0, -0.01), offsetAlong(safety, axes, 0, 0, 0.01)]
        : [coord(axes.origin, axes.size, axes, -0.3, 0.0, -0.2), coord(axes.origin, axes.size, axes, -0.3, 0.0, 0.2)],
    },
    {
      name: "zasleh_axis",
      points: [offsetAlong(muzzle, axes, 0.008, 0, 0), offsetAlong(muzzle, axes, 0.018, 0, 0)],
    },
    {
      name: "stock_axis",
      points: stock
        ? [offsetAlong(stock, axes, -0.03, 0, 0), offsetAlong(stock, axes, 0.03, 0, 0)]
        : [coord(axes.origin, axes.size, axes, -0.85, 0.1, 0), coord(axes.origin, axes.size, axes, -0.7, 0.1, 0)],
    },
    {
      name: "gas_axis",
      points: gas
        ? [offsetAlong(gas, axes, -0.01, 0, 0), offsetAlong(gas, axes, 0.01, 0, 0)]
        : [coord(axes.origin, axes.size, axes, 0.35, 0.35, 0), coord(axes.origin, axes.size, axes, 0.4, 0.35, 0)],
    },
    {
      name: "boltcatch_axis",
      points: boltcatch
        ? [offsetAlong(boltcatch, axes, 0, 0, -0.008), offsetAlong(boltcatch, axes, 0, 0, 0.008)]
        : [
            coord(axes.origin, axes.size, axes, -0.15, 0.05, -0.15),
            coord(axes.origin, axes.size, axes, -0.15, 0.05, 0.15),
          ],
    },
    {
      name: "magrelease_axis",
      points: magrel
        ? [offsetAlong(magrel, axes, 0, 0, -0.008), offsetAlong(magrel, axes, 0, 0, 0.008)]
        : [
            coord(axes.origin, axes.size, axes, -0.22, -0.05, -0.15),
            coord(axes.origin, axes.size, axes, -0.22, -0.05, 0.15),
          ],
    },
    {
      name: "bipod",
      points: [
        coord(axes.origin, axes.size, axes, 0.15, -0.9, -0.7),
        coord(axes.origin, axes.size, axes, 0.15, -0.9, 0.7),
      ],
    },
    { name: "opticView", points: [offsetAlong(eyePt, axes, 0, 0.02, 0)] },
    { name: "zaslehPoint", points: [muzzle] },
    { name: "eye_200", points: [offsetAlong(eyePt, axes, 0, 0.004, 0)] },
    { name: "eye_300", points: [offsetAlong(eyePt, axes, 0, 0.008, 0)] },
    { name: "eye_400", points: [offsetAlong(eyePt, axes, 0, 0.012, 0)] },
    { name: "eye_500", points: [offsetAlong(eyePt, axes, 0, 0.016, 0)] },
  ];

  const missing = specs.filter((s) => !have.has(s.name.toLowerCase()));
  if (missing.length === 0 && existing) {
    log.push("Memory LOD already has the required weapon points.");
    return;
  }

  const lod = existing ?? emptyLod(LOD_RES.memory);
  if (!existing) {
    lod.tags = [
      { active: 1, name: "#UVSet#", data: uvSetEmpty() },
      { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
      { active: 1, name: "#EndOfFile#", data: new Uint8Array() },
    ];
    model.lods.push(lod);
    log.push("Created Memory LOD.");
  }

  for (const spec of missing) addNamedPoints(lod, spec.name, spec.points);
  log.push(`Added ${missing.length} memory point/axis selection(s).`);
}

function ensureVehicleMemory(model: P3dModel, log: string[]) {
  const vis = firstVisualLod(model.lods);
  if (!vis) return;
  const box = bboxOf(vis.points, 0.02);
  const existing = model.lods.find((l) => lodKind(l) === "memory");
  const have = new Set(existing ? namedSelectionsOf(existing).map((s) => s.name.toLowerCase()) : []);
  const lod = existing ?? emptyLod(LOD_RES.memory);
  if (!existing) {
    lod.tags = [
      { active: 1, name: "#UVSet#", data: uvSetEmpty() },
      { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
      { active: 1, name: "#EndOfFile#", data: new Uint8Array() },
    ];
    model.lods.push(lod);
    log.push("Created Memory LOD.");
  }
  const specs: Array<{ name: string; points: Point[] }> = [
    { name: "posun", points: [{ x: box.center[0], y: box.min[1] + 0.9, z: box.center[2] - box.size[2] * 0.15, flags: 0 }] },
    { name: "engine", points: [{ x: box.center[0], y: box.min[1] + 0.4, z: box.max[2] - 0.2, flags: 0 }] },
    { name: "exhaust_start", points: [{ x: box.min[0] + 0.2, y: box.min[1] + 0.2, z: box.min[2] + 0.1, flags: 0 }] },
    { name: "exhaust_end", points: [{ x: box.min[0] + 0.2, y: box.min[1] + 0.25, z: box.min[2] - 0.2, flags: 0 }] },
    { name: "light_l", points: [{ x: box.min[0] + 0.3, y: box.min[1] + 0.55, z: box.max[2], flags: 0 }] },
    { name: "light_l_end", points: [{ x: box.min[0] + 0.3, y: box.min[1] + 0.55, z: box.max[2] + 0.2, flags: 0 }] },
    { name: "light_r", points: [{ x: box.max[0] - 0.3, y: box.min[1] + 0.55, z: box.max[2], flags: 0 }] },
    { name: "light_r_end", points: [{ x: box.max[0] - 0.3, y: box.min[1] + 0.55, z: box.max[2] + 0.2, flags: 0 }] },
    { name: "wheel_1_1_steering", points: [{ x: box.min[0] + 0.2, y: box.min[1] + 0.35, z: box.max[2] - 0.3, flags: 0 }] },
    { name: "wheel_1_2_steering", points: [{ x: box.max[0] - 0.2, y: box.min[1] + 0.35, z: box.max[2] - 0.3, flags: 0 }] },
    { name: "wheel_2_1_steering", points: [{ x: box.min[0] + 0.2, y: box.min[1] + 0.35, z: box.min[2] + 0.3, flags: 0 }] },
    { name: "wheel_2_2_steering", points: [{ x: box.max[0] - 0.2, y: box.min[1] + 0.35, z: box.min[2] + 0.3, flags: 0 }] },
  ];
  let n = 0;
  for (const s of specs) {
    if (have.has(s.name.toLowerCase())) continue;
    addNamedPoints(lod, s.name, s.points);
    n++;
  }
  log.push(n ? `Added ${n} vehicle memory point(s).` : "Vehicle Memory LOD already populated.");
}

function ensureStaticMemory(model: P3dModel, log: string[]) {
  const vis = firstVisualLod(model.lods);
  if (!vis) return;
  const box = bboxOf(vis.points, 0.02);
  if (model.lods.some((l) => lodKind(l) === "memory")) {
    log.push("Memory LOD already present.");
    return;
  }
  const lod = emptyLod(LOD_RES.memory);
  lod.tags = [
    { active: 1, name: "#UVSet#", data: uvSetEmpty() },
    { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
    { active: 1, name: "#EndOfFile#", data: new Uint8Array() },
  ];
  addNamedPoints(lod, "camo", [{ x: box.center[0], y: box.center[1], z: box.center[2], flags: 0 }]);
  model.lods.push(lod);
  log.push("Created stub Memory LOD for the static object.");
}

function offsetAlong(p: Point, axes: Axes, b: number, u: number, s: number): Point {
  const out = { x: p.x, y: p.y, z: p.z, flags: 0 };
  const d = [0, 0, 0];
  d[axes.barrel] = axes.muzzleSign * b;
  d[axes.up] = u;
  d[axes.side] = s;
  out.x += d[0]!;
  out.y += d[1]!;
  out.z += d[2]!;
  return out;
}

function ensureGenericMemory(model: P3dModel, log: string[]) {
  if (model.lods.some((l) => lodKind(l) === "memory")) {
    log.push("Memory LOD already present.");
    return;
  }
  const vis = firstVisualLod(model.lods);
  if (!vis) return;
  const box = bboxOf(vis.points, 0.02);
  const lod = emptyLod(LOD_RES.memory);
  lod.tags = [
    { active: 1, name: "#UVSet#", data: uvSetEmpty() },
    { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
    { active: 1, name: "#EndOfFile#", data: new Uint8Array() },
  ];
  addNamedPoints(lod, "camo", [{ x: box.center[0], y: box.center[1], z: box.center[2], flags: 0 }]);
  model.lods.push(lod);
  log.push("Created a stub Memory LOD.");
}

function addNamedPoints(lod: Lod, name: string, points: Point[]) {
  const start = lod.points.length;
  for (const p of points) {
    lod.points.push(p);
    lod.normals.push([0, 1, 0]);
  }
  const npts = lod.points.length;
  const nfac = lod.faces.length;
  const next: Tag[] = [];
  for (const tag of lod.tags) {
    if (tag.name.startsWith("#")) {
      if (tag.name === "#Mass#" && tag.data.length === start * 4) {
        const data = new Uint8Array(npts * 4);
        data.set(tag.data);
        next.push({ ...tag, data });
      } else {
        next.push(tag);
      }
      continue;
    }
    if (tag.data.length === start + nfac) {
      const data = new Uint8Array(npts + nfac);
      data.set(tag.data.subarray(0, start), 0);
      data.set(tag.data.subarray(start), npts);
      next.push({ ...tag, data });
    } else {
      next.push(tag);
    }
  }
  const maskP = new Uint8Array(npts);
  const maskF = new Uint8Array(nfac);
  for (let i = 0; i < points.length; i++) maskP[start + i] = 1;
  const sel: Tag = { active: 1, name, data: makeSelectionData(maskP, maskF) };
  const eof = next.findIndex((t) => t.name === "#EndOfFile#");
  if (eof >= 0) next.splice(eof, 0, sel);
  else next.push(sel);
  lod.tags = next;
}

function ensureGeometryFamily(
  model: P3dModel,
  log: string[],
  massKg: number,
  resolution: number,
  label: string,
) {
  const existing = model.lods.find((l) => Math.abs(l.resolution - resolution) / resolution < 1e-4);
  if (existing && existing.points.length >= 8 && existing.tags.some((t) => t.name === "#Mass#")) {
    log.push(`${label} LOD already present.`);
    return;
  }
  if (existing) {
    model.lods = model.lods.filter((l) => l !== existing);
    log.push(`Rebuilt undersized ${label} LOD.`);
  } else {
    log.push(`Created ${label} LOD from the visual bounding box.`);
  }
  model.lods.push(buildHullLod(model, resolution, massKg, true));
}

function copyOrBuildHull(
  model: P3dModel,
  log: string[],
  resolution: number,
  label: string,
  withMass: boolean,
) {
  if (model.lods.some((l) => Math.abs(l.resolution - resolution) / Math.max(resolution, 1) < 1e-4)) {
    log.push(`${label} already present.`);
    return;
  }
  const geo = model.lods.find((l) => lodKind(l) === "geometry");
  if (geo) {
    const copy: Lod = {
      major: geo.major,
      minor: geo.minor,
      flags: geo.flags,
      points: geo.points.map((p) => ({ ...p })),
      normals: geo.normals.map((n) => [n[0], n[1], n[2]] as [number, number, number]),
      faces: geo.faces.map((f) => ({
        flags: f.flags,
        texture: f.texture,
        material: f.material,
        verts: f.verts.map((v) => ({ ...v })),
      })),
      tags: geo.tags
        .filter((t) => (withMass ? true : t.name !== "#Mass#"))
        .map((t) => ({ active: t.active, name: t.name, data: t.data.slice() })),
      resolution,
    };
    model.lods.push(copy);
    log.push(`Copied Geometry into ${label}.`);
    return;
  }
  model.lods.push(buildHullLod(model, resolution, 1, withMass));
  log.push(`Created ${label} hull.`);
}

function ensureShadow(model: P3dModel, log: string[]) {
  if (model.lods.some((l) => lodKind(l) === "shadow-volume" || lodKind(l) === "shadow-buffer")) {
    log.push("Shadow LOD already present.");
    return;
  }
  const hull = buildHullLod(model, LOD_RES.shadowVolume, 0, false);
  hull.faces = hull.faces.map((f) => ({ ...f, texture: "", material: "" }));
  model.lods.push(hull);
  log.push("Created Shadow Volume 0 from the collision hull.");
}

function ensureLandContact(model: P3dModel, log: string[]) {
  if (model.lods.some((l) => lodKind(l) === "land-contact")) {
    log.push("Land Contact already present.");
    return;
  }
  const vis = firstVisualLod(model.lods);
  if (!vis) return;
  const box = bboxOf(vis.points, 0.02);
  const lod = emptyLod(LOD_RES.landContact);
  lod.tags = [
    { active: 1, name: "#UVSet#", data: uvSetEmpty() },
    { active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") },
    { active: 1, name: "#EndOfFile#", data: new Uint8Array() },
  ];
  const y = box.min[1];
  addNamedPoints(lod, "pac", [
    { x: box.min[0], y, z: box.min[2], flags: 0 },
    { x: box.max[0], y, z: box.min[2], flags: 0 },
    { x: box.min[0], y, z: box.max[2], flags: 0 },
    { x: box.max[0], y, z: box.max[2], flags: 0 },
  ]);
  model.lods.push(lod);
  log.push("Created Land Contact from the visual footprint.");
}

function buildHullLod(model: P3dModel, resolution: number, massKg: number, withMass: boolean): Lod {
  const vis = firstVisualLod(model.lods)!;
  const box = bboxOf(vis.points, vis.points.length > 32 ? 0.02 : 0);
  const pad = 0.002;
  const min = [box.min[0] - pad, box.min[1] - pad, box.min[2] - pad];
  const max = [box.max[0] + pad, box.max[1] + pad, box.max[2] + pad];
  const corners: Point[] = [];
  for (const x of [min[0], max[0]])
    for (const y of [min[1], max[1]])
      for (const z of [min[2], max[2]]) corners.push({ x: x!, y: y!, z: z!, flags: 0 });
  const quads: number[][] = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const normals: Array<[number, number, number]> = [];
  const faces: Face[] = [];
  for (const q of quads) {
    const a = corners[q[0]!]!;
    const b = corners[q[1]!]!;
    const c = corners[q[2]!]!;
    const n = faceNormal(a, b, c);
    const verts = q.map((idx) => {
      const ni = normals.length;
      normals.push(n);
      const p = corners[idx]!;
      return { point: idx, normal: ni, u: p.x, v: p.y };
    });
    faces.push({
      verts,
      flags: 0,
      texture: "",
      material: "a3\\data_f\\penetration\\weapon_plate.rvmat",
    });
  }
  const npts = corners.length;
  const nfac = faces.length;
  const component = new Uint8Array(npts + nfac).fill(1);
  const tags: Tag[] = [{ active: 1, name: "#UVSet#", data: uvSetFromFaces(faces) }];
  if (withMass) {
    const per = massKg / npts;
    const mass = new Uint8Array(npts * 4);
    const dv = new DataView(mass.buffer);
    for (let i = 0; i < npts; i++) dv.setFloat32(i * 4, per, true);
    tags.push({ active: 1, name: "#Mass#", data: mass });
  }
  tags.push({ active: 1, name: "#Property#", data: makePropertyData("autocenter", "0") });
  tags.push({ active: 1, name: "component01", data: component });
  tags.push({ active: 1, name: "#EndOfFile#", data: new Uint8Array() });
  return {
    major: 28,
    minor: 256,
    flags: 0,
    points: corners,
    normals,
    faces,
    tags,
    resolution,
  };
}

function faceNormal(a: Point, b: Point, c: Point): [number, number, number] {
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
  return [nx / len, ny / len, nz / len];
}

function emptyLod(resolution: number): Lod {
  return {
    major: 28,
    minor: 256,
    flags: 0,
    points: [],
    normals: [],
    faces: [],
    tags: [{ active: 1, name: "#EndOfFile#", data: new Uint8Array() }],
    resolution,
  };
}

function uvSetEmpty() {
  const d = new Uint8Array(4);
  new DataView(d.buffer).setUint32(0, 0, true);
  return d;
}

function uvSetFromFaces(faces: Face[]) {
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
