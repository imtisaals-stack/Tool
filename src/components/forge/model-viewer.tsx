"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { memoryPointsOf, type P3dModel, type PreviewMesh } from "@/lib/p3d";

export function ModelViewer({
  mesh,
  model,
  showMemory,
  memoryHighlight,
  pickFaces,
  onPick,
}: {
  mesh: PreviewMesh | null;
  model: P3dModel | null;
  showMemory: boolean;
  memoryHighlight?: string | null;
  pickFaces?: number[] | null;
  onPick?: (hit: { lodIndex: number; faceIndex: number; x: number; y: number; z: number }) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const meshRef = useRef(mesh);
  const modelRef = useRef(model);
  const showMemRef = useRef(showMemory);
  const memHiRef = useRef(memoryHighlight);
  const onPickRef = useRef(onPick);
  const sourceFacesRef = useRef<Uint32Array | null>(null);
  const colorAttrRef = useRef<THREE.BufferAttribute | null>(null);
  const baseColorRef = useRef<Float32Array | null>(null);
  meshRef.current = mesh;
  modelRef.current = model;
  showMemRef.current = showMemory;
  memHiRef.current = memoryHighlight;
  onPickRef.current = onPick;

  useEffect(() => {
    if (!wrapRef.current) return;
    const wrap: HTMLDivElement = wrapRef.current;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c0d0f);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
    camera.position.set(0.8, 0.35, 0.9);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    wrap.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xb8bcc4, 0.55);
    scene.add(ambient);
    const key = new THREE.DirectionalLight(0xe8e6e1, 1.1);
    key.position.set(1.4, 2.2, 1.6);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x7a8494, 0.45);
    fill.position.set(-2, 0.4, -1);
    scene.add(fill);

    const grid = new THREE.GridHelper(2, 20, 0x2a2d34, 0x1b1e24);
    scene.add(grid);

    const group = new THREE.Group();
    scene.add(group);

    let meshObj: THREE.Mesh | null = null;
    let memGroup: THREE.Group | null = null;

    const target = new THREE.Vector3();
    let dist = 1.2;
    let theta = 0.7;
    let phi = 1.1;
    let dragging = false;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    function fit(positions: Float32Array) {
      const box = new THREE.Box3();
      const v = new THREE.Vector3();
      for (let i = 0; i < positions.length; i += 3) {
        v.set(positions[i]!, positions[i + 1]!, positions[i + 2]!);
        box.expandByPoint(v);
      }
      const size = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(target);
      dist = Math.max(size.length() * 1.15, 0.25);
      grid.position.copy(target);
      grid.position.y = box.min.y;
    }

    function rebuild() {
      if (meshObj) {
        group.remove(meshObj);
        meshObj.geometry.dispose();
        (meshObj.material as THREE.Material).dispose();
        meshObj = null;
      }
      if (memGroup) {
        group.remove(memGroup);
        memGroup.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
        memGroup = null;
      }
      const m = meshRef.current;
      if (!m || m.vertexCount < 3) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
      if (m.colors) {
        geo.setAttribute("color", new THREE.BufferAttribute(m.colors, 3));
        colorAttrRef.current = geo.getAttribute("color") as THREE.BufferAttribute;
        baseColorRef.current = new Float32Array(m.colors);
      }
      sourceFacesRef.current = m.sourceFaces ?? null;
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.18,
        side: THREE.DoubleSide,
      });
      meshObj = new THREE.Mesh(geo, mat);
      group.add(meshObj);
      fit(m.positions);

      if (showMemRef.current && modelRef.current) {
        const pts = memoryPointsOf(modelRef.current);
        memGroup = new THREE.Group();
        const sgeo = new THREE.SphereGeometry(0.006, 10, 8);
        const want = memHiRef.current?.toLowerCase();
        for (const p of pts) {
          const hot = want && p.name.toLowerCase() === want;
          const s = new THREE.Mesh(
            sgeo,
            new THREE.MeshBasicMaterial({ color: hot ? 0xe8d7b0 : 0xc4a574 }),
          );
          s.position.set(p.x, p.y, p.z);
          if (hot) s.scale.setScalar(2.6);
          memGroup.add(s);
        }
        group.add(memGroup);
      }
    }

    function resize() {
      const w = wrap.clientWidth || 1;
      const h = wrap.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();
    rebuild();

    function onDown(e: PointerEvent) {
      dragging = true;
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      wrap.setPointerCapture(e.pointerId);
    }
    function onMove(e: PointerEvent) {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      theta -= dx * 0.008;
      phi = Math.min(Math.max(0.12, phi - dy * 0.008), Math.PI - 0.12);
    }
    function onUp(e: PointerEvent) {
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      dragging = false;
      if (moved > 5 || !meshObj || !onPickRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObject(meshObj, false)[0];
      if (!hit || hit.faceIndex == null) return;
      const source = sourceFacesRef.current?.[hit.faceIndex] ?? hit.faceIndex;
      onPickRef.current({
        lodIndex: meshRef.current?.lodIndex ?? 0,
        faceIndex: source,
        x: hit.point.x,
        y: hit.point.y,
        z: hit.point.z,
      });
    }
    function onWheel(e: WheelEvent) {
      e.preventDefault();
      dist *= e.deltaY > 0 ? 1.08 : 0.92;
      dist = Math.min(Math.max(dist, 0.08), 40);
    }
    wrap.addEventListener("pointerdown", onDown);
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerup", onUp);
    wrap.addEventListener("pointerleave", onUp);
    wrap.addEventListener("wheel", onWheel, { passive: false });

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      camera.position.set(
        target.x + dist * Math.sin(phi) * Math.cos(theta),
        target.y + dist * Math.cos(phi),
        target.z + dist * Math.sin(phi) * Math.sin(theta),
      );
      camera.lookAt(target);
      renderer.render(scene, camera);
    };
    loop();

    const observer = new MutationObserver(() => {});
    observer.disconnect();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener("pointerdown", onDown);
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerup", onUp);
      wrap.removeEventListener("pointerleave", onUp);
      wrap.removeEventListener("wheel", onWheel);
      renderer.dispose();
      renderer.domElement.remove();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mat = o.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
    };
  }, []);

  useEffect(() => {
    if (!wrapRef.current) return;
    const wrap: HTMLDivElement = wrapRef.current;
    wrap.dispatchEvent(new Event("rebuild"));
  }, [mesh, model, showMemory]);

  useEffect(() => {
    const attr = colorAttrRef.current;
    const base = baseColorRef.current;
    const src = sourceFacesRef.current;
    if (!attr || !base || !src) return;
    const hot = new Set(pickFaces ?? []);
    const arr = attr.array as Float32Array;
    for (let tri = 0; tri < src.length; tri++) {
      const on = hot.has(src[tri]!);
      for (let v = 0; v < 3; v++) {
        const o = tri * 9 + v * 3;
        arr[o] = on ? 0.9 : base[o]!;
        arr[o + 1] = on ? 0.45 : base[o + 1]!;
        arr[o + 2] = on ? 0.22 : base[o + 2]!;
      }
    }
    attr.needsUpdate = true;
  }, [pickFaces, mesh]);

  return (
    <div ref={wrapRef} className="relative h-full min-h-[240px] w-full touch-none bg-bg">
      {!mesh ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
          Drop a mesh to inspect it
        </div>
      ) : (
        <p className="pointer-events-none absolute bottom-3 left-3 text-[11px] text-subtle">
          Click a part, then ask the model to name or explain it
        </p>
      )}
    </div>
  );
}
