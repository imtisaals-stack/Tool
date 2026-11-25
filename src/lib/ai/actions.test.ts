import assert from "node:assert/strict";
import test from "node:test";
import { meshToP3d, importMeshFile } from "../mesh/import.ts";
import { namedSelectionsOf } from "../p3d/lod.ts";
import { applyAiActions, parseAiPayload } from "./actions.ts";
import { clusterFaces, facesInRegion } from "./pick.ts";
import { defaultForgeOptions } from "../p3d/forge.ts";

const obj = `o camo
v 0 0 0
v 0.2 0 0
v 0 0.1 0
f 1 2 3
o bolt
v 0 0 0.4
v 0.05 0 0.4
v 0 0.05 0.5
f 4 5 6
`;

function rifle() {
  const mesh = importMeshFile("rifle.obj", new TextEncoder().encode(obj).buffer, {
    units: "m",
    upAxis: "y",
  });
  return meshToP3d(mesh, "rifle.obj");
}

test("parse and apply a rename plus highlight", () => {
  const model = rifle();
  const parsed = parseAiPayload(
    'Sure\n{"reply":"That group is the bolt.","actions":[{"op":"highlight","name":"bolt"},{"op":"rename_selection","from":"camo","to":"camo1"}]}',
  );
  assert.equal(parsed.reply, "That group is the bolt.");
  assert.equal(parsed.actions.length, 2);
  const effect = applyAiActions(model, defaultForgeOptions("rifle.obj"), parsed.actions);
  assert.equal(effect.highlight, "camo1");
  const names = namedSelectionsOf(effect.model.lods[0]!).map((s) => s.name);
  assert.ok(names.includes("camo1"));
  assert.ok(names.includes("bolt"));
  assert.ok(effect.configCpp?.includes("class CfgPatches"));
});

test("a click can be named and a region can be selected", () => {
  const model = rifle();
  const faces = clusterFaces(model.lods[0]!, 0);
  assert.ok(faces.includes(0));
  const muzzle = facesInRegion(model.lods[0]!, "muzzle");
  assert.ok(muzzle.length > 0);
  assert.ok(muzzle.length < model.lods[0]!.faces.length);
  const named = applyAiActions(
    model,
    defaultForgeOptions("rifle.obj"),
    [{ op: "name_picked", name: "trigger" }],
    {
      lodIndex: 0,
      faceIndex: 0,
      x: 0,
      y: 0,
      z: 0,
      selections: ["camo"],
      faces,
    },
  );
  assert.ok(namedSelectionsOf(named.model.lods[0]!).some((s) => s.name === "trigger"));
  const region = applyAiActions(model, defaultForgeOptions("rifle.obj"), [
    { op: "select_region", region: "muzzle", name: "zasleh" },
  ]);
  const sel = namedSelectionsOf(region.model.lods[0]!).find((s) => s.name === "zasleh");
  assert.ok(sel && sel.faceCount > 0);
});

test("forge action adds a memory lod", () => {
  const model = rifle();
  const effect = applyAiActions(model, defaultForgeOptions("rifle.p3d"), [{ op: "forge" }]);
  assert.equal(effect.forged, true);
  assert.ok(effect.model.lods.length > 1);
  assert.match(effect.modelCfg ?? "", /CfgModels/);
});
