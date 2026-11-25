import { bboxOf, firstVisualLod, namedSelectionsOf } from "../p3d/lod";
import { memoryPointsOf } from "../p3d/configs";
import { summarizeLods } from "../p3d/diagnose";
import type { ForgeOptions, Issue, P3dModel } from "../p3d/types";
import type { MeshPick } from "./pick";

export function modelSnapshot(
  model: P3dModel,
  options: ForgeOptions,
  issues: Issue[],
  pick?: MeshPick | null,
) {
  const lods = summarizeLods(model);
  const vis = firstVisualLod(model.lods);
  const sels = vis ? namedSelectionsOf(vis) : [];
  const box = vis ? bboxOf(vis.points, vis.points.length > 32 ? 0.02 : 0) : null;
  const memory = memoryPointsOf(model);
  const lines = [
    `file: ${model.filename}`,
    `template: ${options.template}`,
    `class: ${options.className}`,
    `display: ${options.displayName}`,
    `prefix: ${options.prefix}`,
    `massKg: ${options.massKg}`,
    `magazine: ${options.magazineName}`,
    box ? `size_m: ${box.size.map((n) => n.toFixed(3)).join(" x ")} (x y z)` : "size_m: empty",
    "lods:",
    ...lods.slice(0, 16).map((l) => `  ${l.index} ${l.label} pts=${l.points} faces=${l.faces} sels=${l.selections}`),
    "visual_selections:",
    ...(sels.length
      ? sels.slice(0, 48).map((s) => `  ${s.name} points=${s.pointCount} faces=${s.faceCount}`)
      : ["  (none)"]),
    "memory_points:",
    ...(memory.length
      ? memory.slice(0, 36).map((p) => `  ${p.name} xyz=${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)} n=${p.count}`)
      : ["  (none)"]),
    "issues:",
    ...(issues.length
      ? issues.slice(0, 14).map((i) => `  ${i.severity}: ${i.title}`)
      : ["  (none)"]),
    pick
      ? `picked_face: ${pick.faceIndex} xyz=${pick.x.toFixed(3)},${pick.y.toFixed(3)},${pick.z.toFixed(3)} selections=${pick.selections.join(",") || "(none)"}`
      : "picked_face: (user has not clicked the mesh)",
    pick ? `picked_cluster: ${pick.faces.length} faces on lod ${pick.lodIndex}` : "picked_cluster: 0",
  ];
  return lines.join("\n");
}
