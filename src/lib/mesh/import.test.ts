import assert from "node:assert/strict";
import test from "node:test";
import { parseP3d } from "../p3d/parse.ts";
import { writeP3d } from "../p3d/write.ts";
import { demoRifleStl, importMeshFile, meshToP3d } from "./import.ts";

test("binary STL becomes an MLOD resolution LOD in metres", () => {
  const stl = demoRifleStl();
  const mesh = importMeshFile("demo_rifle.stl", stl, { units: "auto", upAxis: "y" });
  assert.ok(mesh.triangles >= 12);
  assert.equal(mesh.scaleApplied, 0.001);
  const visual = meshToP3d(mesh, "demo_rifle.stl");
  assert.equal(visual.filename, "demo_rifle.p3d");
  assert.equal(visual.lods.length, 1);
  assert.equal(visual.lods[0]!.resolution, 1);
  const back = parseP3d(writeP3d(visual), "demo_rifle.p3d");
  assert.equal(back.version, 257);
  assert.equal(back.lods[0]!.faces.length, visual.lods[0]!.faces.length);
  assert.ok(back.lods[0]!.points.length > 8);
  const names = back.lods[0]!.tags.map((t) => t.name);
  assert.ok(names.includes("camo"));
  let max = 0;
  for (const p of back.lods[0]!.points) max = Math.max(max, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z));
  assert.ok(max < 2, `expected metre scale, longest was ${max}`);
});

test("OBJ groups become named selections", () => {
  const obj = `o bolt
v 0 0 0
v 1 0 0
v 0 1 0
f 1 2 3
o magazine
v 0 0 1
v 1 0 1
v 0 1 1
f 4 5 6
`;
  const buf = new TextEncoder().encode(obj).buffer;
  const mesh = importMeshFile("parts.obj", buf, { units: "m", upAxis: "y" });
  assert.deepEqual(mesh.groups.sort(), ["bolt", "magazine"]);
  const model = meshToP3d(mesh, "parts.obj");
  const names = model.lods[0]!.tags.map((t) => t.name);
  assert.ok(names.includes("bolt"));
  assert.ok(names.includes("magazine"));
  const back = parseP3d(writeP3d(model), "parts.p3d");
  assert.equal(back.lods[0]!.faces.length, 2);
});

test("ASCII PLY and OFF import", () => {
  const ply = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
element face 1
property list uchar int vertex_indices
end_header
0 0 0
1 0 0
0 1 0
3 0 1 2
`;
  const off = `OFF
3 1 0
0 0 0
1 0 0
0 0 1
3 0 1 2
`;
  const plyMesh = importMeshFile("t.ply", new TextEncoder().encode(ply).buffer, { units: "m", upAxis: "z" });
  const offMesh = importMeshFile("t.off", new TextEncoder().encode(off).buffer, { units: "m", upAxis: "y" });
  assert.equal(plyMesh.triangles, 1);
  assert.equal(offMesh.triangles, 1);
  let span = 0;
  for (let i = 0; i < plyMesh.positions.length; i++) span = Math.max(span, Math.abs(plyMesh.positions[i]!));
  assert.ok(span > 0.5, "Z-up remap should keep the triangle about a metre across");
});
