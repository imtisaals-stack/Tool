import { diagnose, generateAddonFiles } from "../p3d";
import { forgeP3d } from "../p3d/forge";
import {
  cloneModel,
  firstVisualLod,
  lodKind,
  makePropertyData,
  makeSelectionData,
  namedSelectionsOf,
} from "../p3d/lod";
import type { ForgeOptions, Lod, P3dModel, TemplateId } from "../p3d/types";
import { TEMPLATES } from "../p3d/templates";
import { facesInRegion, type MeshPick, type MeshRegion } from "./pick";

const TEMPLATES_IDS = new Set(TEMPLATES.map((t) => t.id));

export type AiAction =
  | { op: "highlight"; name: string }
  | { op: "highlight_memory"; name: string }
  | { op: "show_lod"; index: number }
  | { op: "rename_selection"; from: string; to: string }
  | { op: "delete_selection"; name: string }
  | { op: "set_property"; key: string; value: string; lod?: string }
  | { op: "move_memory"; name: string; x: number; y: number; z: number; mode?: string }
  | {
      op: "set_identity";
      template?: string;
      className?: string;
      displayName?: string;
      prefix?: string;
      author?: string;
      massKg?: number;
      magazineName?: string;
    }
  | { op: "forge" }
  | { op: "name_picked"; name: string }
  | { op: "select_region"; region: string; name?: string };

export interface AiEffect {
  model: P3dModel;
  options: ForgeOptions;
  notes: string[];
  highlight: string | null;
  memoryHighlight: string | null;
  lodIndex: number | null;
  focus: "selections" | "memory" | "lods" | "log" | "diagnose" | null;
  changed: boolean;
  forged: boolean;
  base: P3dModel;
  configCpp?: string;
  modelCfg?: string;
}

export function applyAiActions(
  model: P3dModel,
  options: ForgeOptions,
  actions: AiAction[],
  pick?: MeshPick | null,
): AiEffect {
  let next = cloneModel(model);
  let nextOptions = { ...options };
  const notes: string[] = [];
  let highlight: string | null = null;
  let memoryHighlight: string | null = null;
  let lodIndex: number | null = null;
  let focus: AiEffect["focus"] = null;
  let changed = false;
  let wantForge = false;

  for (const action of actions) {
    try {
      if (action.op === "highlight") {
        const name = resolveName(next, action.name);
        if (!name) {
          notes.push(`No selection matching “${action.name}”.`);
          continue;
        }
        highlight = name;
        focus = "selections";
        notes.push(`Selected “${name}”.`);
      } else if (action.op === "highlight_memory") {
        const name = resolveName(next, action.name, "memory");
        if (!name) {
          notes.push(`No memory point matching “${action.name}”.`);
          continue;
        }
        memoryHighlight = name;
        focus = "memory";
        notes.push(`Selected memory point “${name}”.`);
      } else if (action.op === "show_lod") {
        if (!next.lods[action.index]) {
          notes.push(`LOD index ${action.index} is out of range.`);
          continue;
        }
        lodIndex = action.index;
        focus = "lods";
        notes.push(`Showing LOD ${action.index}.`);
      } else if (action.op === "rename_selection") {
        const from = resolveName(next, action.from);
        const to = sanitizeSelection(action.to);
        if (!from) {
          notes.push(`Cannot rename “${action.from}” — not on this model.`);
          continue;
        }
        let n = 0;
        for (const lod of next.lods) {
          for (const tag of lod.tags) {
            if (tag.name.toLowerCase() === from.toLowerCase()) {
              tag.name = to;
              n++;
            }
          }
        }
        changed = true;
        highlight = to;
        notes.push(`Renamed “${from}” to “${to}” on ${n} LOD(s).`);
      } else if (action.op === "delete_selection") {
        const name = resolveName(next, action.name);
        if (!name) {
          notes.push(`Cannot delete “${action.name}” — not on this model.`);
          continue;
        }
        for (const lod of next.lods) {
          lod.tags = lod.tags.filter((tag) => tag.name.toLowerCase() !== name.toLowerCase());
        }
        changed = true;
        if (highlight?.toLowerCase() === name.toLowerCase()) highlight = null;
        notes.push(`Removed selection “${name}”.`);
      } else if (action.op === "set_property") {
        const key = action.key.trim().toLowerCase();
        const value = String(action.value);
        const lods =
          action.lod === "all" ? next.lods : [firstVisualLod(next.lods)].filter((l) => !!l);
        for (const lod of lods) {
          if (!lod) continue;
          const existing = lod.tags.find(
            (tag) => tag.name === "#Property#" && readPropKey(tag.data) === key,
          );
          if (existing) existing.data = makePropertyData(key, value);
          else {
            const eof = lod.tags.findIndex((tag) => tag.name === "#EndOfFile#");
            const tag = { active: 1, name: "#Property#", data: makePropertyData(key, value) };
            if (eof >= 0) lod.tags.splice(eof, 0, tag);
            else lod.tags.push(tag);
          }
        }
        changed = true;
        notes.push(`Set ${key}=${value}.`);
      } else if (action.op === "move_memory") {
        const moved = moveMemory(next, action.name, action.x, action.y, action.z, action.mode);
        if (!moved) {
          notes.push(`Cannot move “${action.name}” — not a memory point.`);
          continue;
        }
        changed = true;
        memoryHighlight = moved;
        focus = "memory";
        notes.push(`Moved “${moved}”.`);
      } else if (action.op === "set_identity") {
        if (action.template && TEMPLATES_IDS.has(action.template as TemplateId)) {
          nextOptions.template = action.template as TemplateId;
        } else if (action.template) {
          notes.push(`Unknown template “${action.template}”.`);
        }
        if (action.className) nextOptions.className = action.className.replace(/[^A-Za-z0-9_]/g, "_");
        if (action.displayName) nextOptions.displayName = action.displayName;
        if (action.prefix) nextOptions.prefix = action.prefix.replace(/[^A-Za-z0-9_]/g, "_");
        if (action.author != null) nextOptions.author = action.author;
        if (typeof action.massKg === "number" && Number.isFinite(action.massKg)) {
          nextOptions.massKg = action.massKg;
        }
        if (action.magazineName) nextOptions.magazineName = action.magazineName;
        changed = true;
        notes.push("Updated class, prefix, or template.");
      } else if (action.op === "forge") {
        wantForge = true;
      } else if (action.op === "name_picked") {
        if (!pick) {
          notes.push("Click a face on the mesh first, then ask me to name it.");
          continue;
        }
        const lod = next.lods[pick.lodIndex];
        if (!lod) {
          notes.push("The click is not on a loaded LOD.");
          continue;
        }
        const name = sanitizeSelection(action.name);
        const faces = pick.faces.length ? pick.faces : [pick.faceIndex];
        writeSelection(lod, name, faces);
        highlight = name;
        focus = "selections";
        changed = true;
        notes.push(`Named ${faces.length} clicked face(s) “${name}”.`);
      } else if (action.op === "select_region") {
        const region = normalizeRegion(action.region);
        if (!region) {
          notes.push(`Unknown region “${action.region}”. Use muzzle, stock, grip, top, bottom, left, or right.`);
          continue;
        }
        const lod = firstVisualLod(next.lods);
        if (!lod) {
          notes.push("No visual LOD to select from.");
          continue;
        }
        const faces = facesInRegion(lod, region);
        if (faces.length === 0) {
          notes.push(`No faces in the ${region} region.`);
          continue;
        }
        const name = sanitizeSelection(action.name || region);
        writeSelection(lod, name, faces);
        highlight = name;
        focus = "selections";
        changed = true;
        notes.push(`Selected ${faces.length} face(s) in the ${region} as “${name}”.`);
      }
    } catch (err) {
      notes.push(err instanceof Error ? err.message : "Action failed.");
    }
  }

  let forged = false;
  let base = next;
  let configCpp: string | undefined;
  let modelCfg: string | undefined;
  if (wantForge) {
    base = cloneModel(next);
    const result = forgeP3d(next, nextOptions);
    next = result.model;
    notes.push(...result.log);
    forged = true;
    focus = "log";
    changed = true;
    const cfg = result.files.find((f) => f.path.endsWith("config.cpp"));
    const mdl = result.files.find((f) => f.path.endsWith("model.cfg"));
    configCpp = cfg?.text;
    modelCfg = mdl?.text;
  } else if (changed) {
    const files = generateAddonFiles(next, nextOptions);
    configCpp = files.find((f) => f.path.endsWith("config.cpp"))?.text;
    modelCfg = files.find((f) => f.path.endsWith("model.cfg"))?.text;
  }

  if (changed) {
    const issues = diagnose(next, nextOptions.template);
    const errors = issues.filter((i) => i.severity === "error").length;
    notes.push(`Port check: ${errors} error(s), ${issues.filter((i) => i.severity === "warn").length} warning(s).`);
  }

  return {
    model: next,
    options: nextOptions,
    notes,
    highlight,
    memoryHighlight,
    lodIndex,
    focus,
    changed,
    forged,
    base,
    configCpp,
    modelCfg,
  };
}

export function parseAiPayload(raw: string): { reply: string; actions: AiAction[] } {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return { reply: raw.trim() || "The model returned nothing I could use.", actions: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return { reply: raw.trim(), actions: [] };
  }
  if (!parsed || typeof parsed !== "object") return { reply: raw.trim(), actions: [] };
  const record = parsed as { reply?: unknown; actions?: unknown };
  const reply = typeof record.reply === "string" && record.reply.trim() ? record.reply.trim() : "Done.";
  const actions = Array.isArray(record.actions) ? record.actions.flatMap(coerceAction) : [];
  return { reply, actions };
}

function coerceAction(value: unknown): AiAction[] {
  if (!value || typeof value !== "object") return [];
  const row = value as Record<string, unknown>;
  const op = String(row.op ?? "");
  const str = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : "");
  const num = (k: string) => (typeof row[k] === "number" ? (row[k] as number) : Number(row[k]));
  if (op === "highlight" && str("name")) return [{ op, name: str("name") }];
  if (op === "highlight_memory" && str("name")) return [{ op, name: str("name") }];
  if (op === "show_lod" && Number.isFinite(num("index"))) return [{ op, index: num("index") }];
  if (op === "rename_selection" && str("from") && str("to")) return [{ op, from: str("from"), to: str("to") }];
  if (op === "delete_selection" && str("name")) return [{ op, name: str("name") }];
  if (op === "set_property" && str("key")) {
    return [{ op, key: str("key"), value: str("value"), lod: str("lod") || "visual" }];
  }
  if (op === "move_memory" && str("name") && [num("x"), num("y"), num("z")].every(Number.isFinite)) {
    return [{ op, name: str("name"), x: num("x"), y: num("y"), z: num("z"), mode: str("mode") || "set" }];
  }
  if (op === "set_identity") {
    return [
      {
        op,
        template: str("template") || undefined,
        className: str("className") || undefined,
        displayName: str("displayName") || undefined,
        prefix: str("prefix") || undefined,
        author: str("author") || undefined,
        massKg: Number.isFinite(num("massKg")) ? num("massKg") : undefined,
        magazineName: str("magazineName") || undefined,
      },
    ];
  }
  if (op === "forge") return [{ op: "forge" }];
  if (op === "name_picked" && str("name")) return [{ op, name: str("name") }];
  if (op === "select_region" && str("region")) {
    return [{ op, region: str("region"), name: str("name") || undefined }];
  }
  return [];
}

function writeSelection(lod: Lod, name: string, faceIds: number[]) {
  const pointMask = new Uint8Array(lod.points.length);
  const faceMask = new Uint8Array(lod.faces.length);
  for (const faceIndex of faceIds) {
    const face = lod.faces[faceIndex];
    if (!face) continue;
    faceMask[faceIndex] = 1;
    for (const vert of face.verts) pointMask[vert.point] = 1;
  }
  const data = makeSelectionData(pointMask, faceMask);
  const existing = lod.tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    existing.name = name;
    existing.data = data;
    return;
  }
  const tag = { active: 1, name, data };
  const eof = lod.tags.findIndex((item) => item.name === "#EndOfFile#");
  if (eof >= 0) lod.tags.splice(eof, 0, tag);
  else lod.tags.push(tag);
}

function normalizeRegion(value: string): MeshRegion | null {
  const key = value.trim().toLowerCase();
  if (key === "muzzle" || key === "barrel" || key === "tip") return "muzzle";
  if (key === "front") return "front";
  if (key === "stock" || key === "butt") return "stock";
  if (key === "rear" || key === "back") return "rear";
  if (key === "grip" || key === "handle" || key === "pistolgrip") return "grip";
  if (key === "top" || key === "upper") return "top";
  if (key === "bottom" || key === "lower") return "bottom";
  if (key === "left") return "left";
  if (key === "right") return "right";
  return null;
}

function resolveName(model: P3dModel, wanted: string, only?: "memory") {
  const names = new Set<string>();
  for (const lod of model.lods) {
    if (only === "memory" && lodKind(lod) !== "memory") continue;
    for (const sel of namedSelectionsOf(lod)) names.add(sel.name);
  }
  const list = [...names];
  const exact = list.find((n) => n.toLowerCase() === wanted.trim().toLowerCase());
  if (exact) return exact;
  const partial = list.filter((n) => n.toLowerCase().includes(wanted.trim().toLowerCase()));
  return partial.length === 1 ? partial[0]! : null;
}

function sanitizeSelection(name: string) {
  const cleaned = name.trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_]/g, "");
  if (!cleaned) return "camo";
  return /^[0-9]/.test(cleaned) ? `sel_${cleaned}` : cleaned.slice(0, 63);
}

function readPropKey(data: Uint8Array) {
  let s = "";
  for (let i = 0; i < 64 && i < data.length && data[i]; i++) s += String.fromCharCode(data[i]!);
  return s.toLowerCase();
}

function moveMemory(model: P3dModel, wanted: string, x: number, y: number, z: number, mode?: string) {
  const lod = model.lods.find((l) => lodKind(l) === "memory");
  if (!lod) return null;
  const sel = namedSelectionsOf(lod).find((s) => {
    const w = wanted.trim().toLowerCase();
    return s.name.toLowerCase() === w || (s.name.toLowerCase().includes(w) && w.length > 2);
  });
  if (!sel || sel.pointCount === 0) return null;
  const idxs: number[] = [];
  for (let i = 0; i < sel.points.length; i++) if (sel.points[i]) idxs.push(i);
  let cx = 0,
    cy = 0,
    cz = 0;
  for (const i of idxs) {
    const p = lod.points[i]!;
    cx += p.x;
    cy += p.y;
    cz += p.z;
  }
  cx /= idxs.length;
  cy /= idxs.length;
  cz /= idxs.length;
  const dx = mode === "add" ? x : x - cx;
  const dy = mode === "add" ? y : y - cy;
  const dz = mode === "add" ? z : z - cz;
  for (const i of idxs) {
    const p = lod.points[i]!;
    p.x += dx;
    p.y += dy;
    p.z += dz;
  }
  return sel.name;
}
