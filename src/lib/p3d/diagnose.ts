import {
  bboxOf,
  firstVisualLod,
  isJunkPropertyKey,
  lodKind,
  lodLabel,
  namedSelectionsOf,
  propertiesOf,
  propertyTags,
} from "./lod";
import { familyOf } from "./templates";
import type { Issue, Lod, P3dModel, TemplateId } from "./types";

const WEAPON_MEMORY = [
  "usti hlavne",
  "konec hlavne",
  "eye",
  "nabojnicestart",
  "nabojniceend",
];

const WEAPON_MEMORY_RECOMMENDED = [
  "bolt_axis",
  "trigger_axis",
  "magazine_axis",
  "zasleh_axis",
  "rearsight_axis",
  "frontsight_axis",
];

const WEAPON_SELECTIONS = ["zasleh", "magazine", "bolt", "trigger"];

const PROXY_NEEDLES = {
  muzzle: "weapon_slots\\muzzle",
  top: "weapon_slots\\top",
  side: "weapon_slots\\side",
  mag: "weapon_slots\\magazine",
  under: "weapon_slots\\underbarrel",
};

export function diagnose(model: P3dModel, template: TemplateId): Issue[] {
  const issues: Issue[] = [];
  const family = familyOf(template);
  const kinds = new Set(model.lods.map(lodKind));
  const visual = firstVisualLod(model.lods);
  const memory = model.lods.find((l) => lodKind(l) === "memory");
  const geometry = model.lods.find((l) => lodKind(l) === "geometry");

  if (!visual) {
    issues.push({
      id: "no-visual",
      severity: "error",
      title: "No visual LOD",
      detail: "The file has no resolution (graphical) LOD. Object Builder will not display a mesh.",
    });
    return issues;
  }

  const resLods = model.lods.filter((l) => lodKind(l) === "resolution");
  if (resLods.length === 1 && visual.faces.length > 8000) {
    issues.push({
      id: "few-res-lods",
      severity: "warn",
      title: "Only one resolution LOD",
      detail: `LOD 1.0 has ${visual.faces.length.toLocaleString()} faces. Add 2.0 / 4.0 / 6.0 decimations so distant AI and third-person stay cheap.`,
    });
  }

  const seenRes = new Map<string, number>();
  for (const lod of model.lods) {
    const key = lod.resolution.toExponential(6);
    const prev = seenRes.get(key);
    if (prev !== undefined) {
      issues.push({
        id: `dup-lod-${key}`,
        severity: "warn",
        title: `Duplicate ${lodLabel(lod)}`,
        detail: `Two LODs share resolution ${lod.resolution}. Binarize will keep one of them at random. Drop the smaller copy.`,
        fixId: "drop-duplicate-lods",
      });
    } else {
      seenRes.set(key, lod.points.length);
    }
  }

  for (const lod of model.lods) {
    const junk = propertyTags(lod).filter((p) => isJunkPropertyKey(p.key));
    if (junk.length >= 3) {
      issues.push({
        id: `junk-props-${lod.resolution}`,
        severity: "warn",
        title: `Junk named properties on ${lodLabel(lod)}`,
        detail: `${junk.length} leftover keys (copied from other models): ${junk
          .slice(0, 6)
          .map((p) => p.key)
          .join(", ")}${junk.length > 6 ? "…" : ""}. These confuse binarize and other tools.`,
        fixId: "clean-properties",
      });
      break;
    }
  }

  for (const lod of model.lods) {
    const empty = namedSelectionsOf(lod).filter((s) => s.pointCount === 0 && s.faceCount === 0);
    if (empty.length) {
      issues.push({
        id: `empty-sel-${lod.resolution}`,
        severity: "warn",
        title: `Empty named selections on ${lodLabel(lod)}`,
        detail:
          empty.map((s) => s.name).join(", ") +
          ". Empty animated selections can crash when that LOD becomes active.",
        fixId: "drop-empty-selections",
      });
    }
  }

  const visProps = propertiesOf(visual);
  if (visProps.autocenter === "1") {
    issues.push({
      id: "autocenter",
      severity: "error",
      title: "autocenter is on",
      detail: "Handheld items and most props must set autocenter = 0 or the model jumps to its geometric centre in-game.",
      fixId: "clean-properties",
    });
  }

  if (!kinds.has("memory") && family !== "magazine") {
    issues.push({
      id: "no-memory",
      severity: family === "static" ? "warn" : "error",
      title: "Missing Memory LOD",
      detail:
        family === "weapon"
          ? "No Memory LOD. Muzzle flash, bullet spawn, ironsight eye, and animation axes will not work."
          : family === "vehicle"
            ? "No Memory LOD. Driver, lights, exhaust and wheel bones have nowhere to live."
            : "No Memory LOD. Animation axes and cameras have nowhere to live.",
      fixId: "add-memory",
    });
  } else if (memory) {
    const names = new Set(namedSelectionsOf(memory).map((s) => s.name.toLowerCase()));
    if (family === "weapon") {
      for (const req of WEAPON_MEMORY) {
        if (!names.has(req)) {
          issues.push({
            id: `mem-${req}`,
            severity: "error",
            title: `Memory point “${req}” missing`,
            detail: memoryHint(req),
            fixId: "add-memory",
          });
        }
      }
      for (const rec of WEAPON_MEMORY_RECOMMENDED) {
        if (!names.has(rec)) {
          issues.push({
            id: `mem-rec-${rec}`,
            severity: "info",
            title: `Optional axis “${rec}” missing`,
            detail: "Add this axis if you animate that part in model.cfg.",
            fixId: "add-memory",
          });
        }
      }
    }
    if (family === "accessory" && !names.has("opticview") && !names.has("eye") && !names.has("zaslehpoint")) {
      issues.push({
        id: "acc-eye",
        severity: "warn",
        title: "Accessory has no camera / muzzle memory",
        detail: "Optics need opticView or eye. Muzzle devices need zaslehPoint.",
        fixId: "add-memory",
      });
    }
    if (memory.points.length === 0) {
      issues.push({
        id: "empty-memory",
        severity: "error",
        title: "Memory LOD has no points",
        detail: "The Memory LOD exists but is empty.",
        fixId: "add-memory",
      });
    }
  }

  if (!kinds.has("geometry")) {
    issues.push({
      id: "no-geometry",
      severity: "error",
      title: "Missing Geometry LOD",
      detail: "Without Geometry the object has no collision mass and PhysX / binarize will fail.",
      fixId: "add-geometry",
    });
  } else if (geometry) {
    const mass = geometry.tags.find((t) => t.name === "#Mass#");
    if (!mass) {
      issues.push({
        id: "no-mass",
        severity: "error",
        title: "Geometry LOD has no #Mass#",
        detail: "Every Geometry vertex needs a mass. Object Builder will refuse to binarize otherwise.",
        fixId: "add-geometry",
      });
    }
    const components = namedSelectionsOf(geometry).filter((s) => /^component\d+/i.test(s.name));
    if (components.length === 0) {
      issues.push({
        id: "no-component",
        severity: "warn",
        title: "Geometry has no componentXX selection",
        detail: "Name convex pieces component01, component02, … so PhysX can build convex hulls.",
        fixId: "add-geometry",
      });
    }
    const gbox = bboxOf(geometry.points);
    const vbox = bboxOf(visual.points, 0.01);
    const gLen = Math.hypot(...gbox.size);
    const vLen = Math.hypot(...vbox.size);
    if (vLen > 0.05 && gLen < vLen * 0.35) {
      issues.push({
        id: "tiny-geometry",
        severity: "warn",
        title: "Geometry is much smaller than the visual mesh",
        detail: "Collision box does not cover the model. Rebuild it from the visual bounding box.",
        fixId: "add-geometry",
      });
    }
  }

  if (family === "weapon" || family === "vehicle") {
    if (!kinds.has("fire-geometry")) {
      issues.push({
        id: "no-firegeo",
        severity: "warn",
        title: "Missing Fire Geometry",
        detail: "Bullets and explosions will use View / Geometry instead. Add a Fire Geometry LOD from the same hull.",
        fixId: "add-fire-geometry",
      });
    }
  }

  if (!kinds.has("view-geometry") && family !== "magazine") {
    issues.push({
      id: "no-viewgeo",
      severity: "info",
      title: "Missing View Geometry",
      detail: "Occlusion / AI seeing through the model uses View Geometry. A copy of the collision hull is enough.",
      fixId: "add-view-geometry",
    });
  }

  if ((family === "static" || family === "vehicle") && !kinds.has("land-contact")) {
    issues.push({
      id: "no-landcontact",
      severity: "warn",
      title: "Missing Land Contact",
      detail: "Ground contact points keep the object from sinking. Forge can stamp four footprint vertices.",
      fixId: "add-land-contact",
    });
  }

  const hasShadow =
    kinds.has("shadow-volume") || kinds.has("shadow-buffer") || visProps.lodnoshadow === "1";
  if (!hasShadow) {
    issues.push({
      id: "no-shadow",
      severity: "warn",
      title: "No shadow LOD",
      detail: "Add a Shadow Volume (resolution 10.000) or set lodnoshadow=1 on visual LODs.",
      fixId: "add-shadow",
    });
  }

  if (family === "weapon") {
    const visNames = namedSelectionsOf(visual);
    const visNameSet = new Set(visNames.map((s) => s.name.toLowerCase()));
    for (const sel of WEAPON_SELECTIONS) {
      if (!visNameSet.has(sel) && !visNames.some((s) => s.name.toLowerCase().includes(sel))) {
        issues.push({
          id: `sel-${sel}`,
          severity: sel === "zasleh" || sel === "magazine" ? "warn" : "info",
          title: `Named selection “${sel}” missing on visual LOD`,
          detail:
            sel === "zasleh"
              ? "Muzzle flash (zasleh) must be a named selection or a muzzle_flash proxy."
              : sel === "magazine"
                ? "Magazine hide/reload needs a magazine selection or a magazineslot proxy."
                : `Add a vertex group named ${sel} if that part animates.`,
        });
      }
    }

    const allSel = model.lods.flatMap((l) => namedSelectionsOf(l).map((s) => s.name.toLowerCase()));
    const proxyBlob = allSel.join("\n");
    for (const [slot, needle] of Object.entries(PROXY_NEEDLES)) {
      if (!proxyBlob.includes(needle)) {
        const optional = slot === "under" || template === "pistol" || template === "launcher";
        issues.push({
          id: `proxy-${slot}`,
          severity: optional ? "info" : "warn",
          title: `No ${slot} accessory proxy`,
          detail: `Add proxy:\\a3\\data_f\\proxies\\weapon_slots\\${slot === "mag" ? "magazineslot" : slot === "under" ? "UNDERBARREL" : slot}.001 so attachments snap on.`,
        });
      }
    }
  }

  const vbox = bboxOf(visual.points, 0.01);
  const longest = Math.max(...vbox.size);
  if (longest > 8 && family === "weapon") {
    issues.push({
      id: "huge-scale",
      severity: "warn",
      title: "Model is huge — check units",
      detail: `Longest axis is ${longest.toFixed(2)} m. Arma uses metres. A 1:1 rifle should be ~0.7–1.1 m long.`,
    });
  } else if (longest < 0.05 && visual.points.length > 8) {
    issues.push({
      id: "tiny-scale",
      severity: "warn",
      title: "Model is tiny — check units",
      detail: `Longest axis is ${(longest * 100).toFixed(1)} cm. You may have exported centimetres as metres.`,
    });
  }

  if (issues.length === 0) {
    issues.push({
      id: "clean",
      severity: "info",
      title: "Ready to binarize",
      detail: "Required LODs, memory points and properties look sane for this template.",
    });
  }

  return issues;
}

function memoryHint(name: string) {
  switch (name) {
    case "usti hlavne":
      return "Muzzle end — where the bullet and muzzle flash spawn. Place at the tip of the barrel.";
    case "konec hlavne":
      return "Chamber / barrel start — used with usti hlavne to aim the shot vector.";
    case "eye":
      return "Ironsight camera. Sit it behind the rear aperture, looking down the sights.";
    case "nabojnicestart":
      return "Spent casing spawn, at the ejection port.";
    case "nabojniceend":
      return "Casing flight target, a hand’s width out and up from the port.";
    default:
      return `Required memory point “${name}”.`;
  }
}

export function scoreOf(issues: Issue[]) {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warns = issues.filter((i) => i.severity === "warn").length;
  const max = 100;
  const s = Math.max(0, max - errors * 18 - warns * 6);
  return { score: s, errors, warns };
}

export function summarizeLods(model: P3dModel) {
  return model.lods.map((lod, index) => {
    const { kind, label } = { kind: lodKind(lod), label: lodLabel(lod) };
    const box = bboxOf(lod.points, kind === "resolution" ? 0.01 : 0);
    const sels = namedSelectionsOf(lod);
    return {
      index,
      kind,
      label,
      resolution: lod.resolution,
      points: lod.points.length,
      faces: lod.faces.length,
      selections: sels.length,
      textures: uniqueTextures(lod),
      properties: propertiesOf(lod),
      bbox: box,
    };
  });
}

function uniqueTextures(lod: Lod) {
  const set = new Set<string>();
  for (const f of lod.faces) if (f.texture) set.add(f.texture);
  return [...set];
}
