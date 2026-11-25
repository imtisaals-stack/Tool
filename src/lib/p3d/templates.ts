import type { TemplateFamily, TemplateId } from "./types";

export interface TemplateMeta {
  id: TemplateId;
  family: TemplateFamily;
  label: string;
  blurb: string;
  baseClass: string;
}

export const TEMPLATES: TemplateMeta[] = [
  {
    id: "weapon",
    family: "weapon",
    label: "Rifle / carbine",
    blurb: "Assault rifles, SMGs, machine guns — full weapon slots, reload, ironsights.",
    baseClass: "Rifle_Base_F",
  },
  {
    id: "pistol",
    family: "weapon",
    label: "Pistol",
    blurb: "Sidearms. Same memory points, pistol slots and stance.",
    baseClass: "Pistol_Base_F",
  },
  {
    id: "launcher",
    family: "weapon",
    label: "Launcher",
    blurb: "AT / AA tubes. Magazine is a missile, no muzzle slot by default.",
    baseClass: "Launcher_Base_F",
  },
  {
    id: "magazine",
    family: "magazine",
    label: "Magazine",
    blurb: "Standalone mag / belt P3D plus CfgMagazines and a matching CfgAmmo round.",
    baseClass: "CA_Magazine",
  },
  {
    id: "optic",
    family: "accessory",
    label: "Optic",
    blurb: "Scope / red-dot accessory with OpticsModes and memoryPointCamera.",
    baseClass: "ItemCore",
  },
  {
    id: "muzzle",
    family: "accessory",
    label: "Muzzle device",
    blurb: "Suppressor or flash hider with ItemInfo muzzleEnd.",
    baseClass: "ItemCore",
  },
  {
    id: "vehicle",
    family: "vehicle",
    label: "Vehicle",
    blurb: "Cars, armour, aircraft — driver memory, wheels, lights, PhysX geometry.",
    baseClass: "Car_F",
  },
  {
    id: "static",
    family: "static",
    label: "Static / prop",
    blurb: "Buildings, crates, clutter. Geometry, View Geometry, Land Contact.",
    baseClass: "ThingX",
  },
];

export function templateMeta(id: TemplateId) {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0]!;
}

export function familyOf(id: TemplateId): TemplateFamily {
  return templateMeta(id).family;
}
