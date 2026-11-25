"use client";

import { useCallback, useMemo, useState } from "react";
import {
  Download,
  FileCode2,
  Hammer,
  Layers,
  Loader2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ModelViewer } from "@/components/forge/model-viewer";
import { AskPanel } from "@/components/forge/ask-panel";
import { cn } from "@/lib/utils";
import {
  defaultForgeOptions,
  diagnose,
  downloadBytes,
  firstVisualLod,
  forgeP3d,
  generateAddonFiles,
  memoryPointsOf,
  namedSelectionsOf,
  parseP3d,
  previewOf,
  scoreOf,
  summarizeLods,
  TEMPLATES,
  writeP3d,
  zipAddon,
  type AddonFile,
  type ForgeOptions,
  type Issue,
  type P3dModel,
  type TemplateId,
} from "@/lib/p3d";
import { applyAiActions, type AiAction } from "@/lib/ai/actions";
import { clusterFaces, type MeshPick } from "@/lib/ai/pick";
import { modelSnapshot } from "@/lib/ai/snapshot";
import {
  demoRifleStl,
  importMeshFile,
  meshExtension,
  meshToP3d,
  type ImportUnits,
  type UpAxis,
} from "@/lib/mesh/import";

type Tab = "diagnose" | "lods" | "selections" | "memory" | "config" | "modelcfg" | "log";

export function ForgeApp() {
  const [status, setStatus] = useState<"idle" | "parsing" | "ready" | "forging" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [original, setOriginal] = useState<P3dModel | null>(null);
  const [model, setModel] = useState<P3dModel | null>(null);
  const [options, setOptions] = useState<ForgeOptions>(defaultForgeOptions("weapon_f"));
  const [issues, setIssues] = useState<Issue[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [files, setFiles] = useState<AddonFile[]>([]);
  const [configCpp, setConfigCpp] = useState("");
  const [modelCfg, setModelCfg] = useState("");
  const [lodPick, setLodPick] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [memoryHighlight, setMemoryHighlight] = useState<string | null>(null);
  const [pick, setPick] = useState<MeshPick | null>(null);
  const [tab, setTab] = useState<Tab>("diagnose");
  const [showMemory, setShowMemory] = useState(true);
  const [forged, setForged] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [units, setUnits] = useState<ImportUnits>("auto");
  const [upAxis, setUpAxis] = useState<UpAxis>("y");
  const [sourceKind, setSourceKind] = useState<"p3d" | "mesh" | null>(null);
  const [sourceFile, setSourceFile] = useState<{ name: string; buffer: ArrayBuffer } | null>(null);

  const score = useMemo(() => scoreOf(issues), [issues]);
  const lods = useMemo(() => (model ? summarizeLods(model) : []), [model]);
  const selections = useMemo(() => {
    if (!model) return [];
    const vis = firstVisualLod(model.lods);
    return vis ? namedSelectionsOf(vis) : [];
  }, [model]);
  const memory = useMemo(() => (model ? memoryPointsOf(model) : []), [model]);
  const preview = useMemo(
    () => (model ? previewOf(model, lodPick, highlight) : null),
    [model, lodPick, highlight],
  );
  const snapshot = useMemo(
    () => (model ? modelSnapshot(model, options, issues, pick) : "No model loaded."),
    [model, options, issues, pick],
  );

  const commit = useCallback(
    (parsed: P3dModel, opts: ForgeOptions, notes: string[], forgeNow: boolean) => {
      if (forgeNow) {
        const result = forgeP3d(parsed, opts);
        const found = diagnose(result.model, opts.template);
        setOriginal(parsed);
        setModel(result.model);
        setOptions(opts);
        setIssues(found);
        setFiles(result.files);
        setConfigCpp(result.files.find((f) => f.path.endsWith("config.cpp"))?.text ?? "");
        setModelCfg(result.files.find((f) => f.path.endsWith("model.cfg"))?.text ?? "");
        setLog([...notes, ...result.log]);
        setForged(true);
        setLodPick(null);
        setHighlight(null);
        setMemoryHighlight(null);
        setPick(null);
      } else {
        const found = diagnose(parsed, opts.template);
        const addon = generateAddonFiles(parsed, opts);
        setOriginal(parsed);
        setModel(parsed);
        setOptions(opts);
        setIssues(found);
        setFiles(addon);
        setConfigCpp(addon.find((f) => f.path.endsWith("config.cpp"))?.text ?? "");
        setModelCfg(addon.find((f) => f.path.endsWith("model.cfg"))?.text ?? "");
        setLog(notes);
        setForged(false);
        setLodPick(null);
        setHighlight(null);
        setMemoryHighlight(null);
        setPick(null);
      }
      setStatus("ready");
      setTab(forgeNow ? "log" : "diagnose");
    },
    [],
  );

  const ingest = useCallback(
    async (buffer: ArrayBuffer, filename: string, nextUnits: ImportUnits, nextUp: UpAxis) => {
      setStatus("parsing");
      setError(null);
      setUnits(nextUnits);
      setUpAxis(nextUp);
      try {
        if (meshExtension(filename)) {
          const mesh = importMeshFile(filename, buffer, { units: nextUnits, upAxis: nextUp });
          const visual = meshToP3d(mesh, filename);
          const opts = { ...defaultForgeOptions(visual.filename), template: options.template };
          const notes = [
            `Imported ${mesh.format} “${filename}” — ${mesh.triangles.toLocaleString()} triangles, ${visual.lods[0]?.points.length.toLocaleString()} welded vertices.`,
            ...mesh.notes,
            mesh.groups.length
              ? `OBJ/glTF groups became named selections: ${mesh.groups.slice(0, 8).join(", ")}${mesh.groups.length > 8 ? "…" : ""}.`
              : "No groups in the source — every face is in selection “camo”.",
            "Built resolution LOD 1.0 and forged Memory, Geometry and configs. Re-check scale before you binarize.",
          ];
          setSourceKind("mesh");
          setSourceFile({ name: filename, buffer });
          commit(visual, opts, notes, true);
          return;
        }
        const parsed = parseP3d(buffer, filename);
        const opts = { ...defaultForgeOptions(filename), template: options.template };
        setSourceKind("p3d");
        setSourceFile({ name: filename, buffer });
        commit(parsed, opts, [`Parsed ${filename} — ${parsed.lods.length} LODs, version ${parsed.version}.`], false);
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Failed to read that file.");
      }
    },
    [commit, options.template],
  );

  const onFile = useCallback(
    (file: File) => {
      void file.arrayBuffer().then((buf) => ingest(buf, file.name, units, upAxis));
    },
    [ingest, units, upAxis],
  );

  const loadSample = useCallback(
    async (url: string, name: string) => {
      setStatus("parsing");
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error("Sample failed to load.");
        const buf = await res.arrayBuffer();
        await ingest(buf, name, units, upAxis);
      } catch (err) {
        setStatus("error");
        setError(err instanceof Error ? err.message : "Sample failed to load.");
      }
    },
    [ingest, units, upAxis],
  );

  const reloadMesh = (nextUnits: ImportUnits, nextUp: UpAxis) => {
    setUnits(nextUnits);
    setUpAxis(nextUp);
    if (sourceKind === "mesh" && sourceFile) {
      void ingest(sourceFile.buffer, sourceFile.name, nextUnits, nextUp);
    }
  };

  const applyTemplate = (template: TemplateId) => {
    const next = { ...options, template };
    setOptions(next);
    if (model) {
      setIssues(diagnose(model, template));
      const addon = generateAddonFiles(model, next);
      setFiles(addon);
      setConfigCpp(addon.find((f) => f.path.endsWith("config.cpp"))?.text ?? "");
      setModelCfg(addon.find((f) => f.path.endsWith("model.cfg"))?.text ?? "");
    }
  };

  const applyAssistant = (actions: AiAction[]) => {
    if (!model) return ["No model is open."];
    const effect = applyAiActions(model, options, actions, pick);
    if (effect.changed) {
      if (effect.forged) setOriginal(effect.base);
      else setOriginal(effect.model);
      setModel(effect.model);
      setOptions(effect.options);
      setIssues(diagnose(effect.model, effect.options.template));
      if (effect.configCpp != null) setConfigCpp(effect.configCpp);
      if (effect.modelCfg != null) setModelCfg(effect.modelCfg);
      if (effect.forged) {
        const packed = generateAddonFiles(effect.model, effect.options).map((file) => {
          if (file.path.endsWith("config.cpp") && effect.configCpp) return { ...file, text: effect.configCpp };
          if (file.path.endsWith("model.cfg") && effect.modelCfg) return { ...file, text: effect.modelCfg };
          return file;
        });
        setFiles(packed);
        setForged(true);
      } else {
        setFiles(generateAddonFiles(effect.model, effect.options));
      }
      setLog(effect.notes);
    }
    if (effect.highlight) setHighlight(effect.highlight);
    if (effect.memoryHighlight) setMemoryHighlight(effect.memoryHighlight);
    if (effect.lodIndex != null) setLodPick(effect.lodIndex);
    if (effect.focus) setTab(effect.focus);
    return effect.notes;
  };

  const onMeshPick = (hit: { lodIndex: number; faceIndex: number; x: number; y: number; z: number }) => {
    if (!model) return;
    const lod = model.lods[hit.lodIndex];
    if (!lod) return;
    const faces = clusterFaces(lod, hit.faceIndex);
    const selections = namedSelectionsOf(lod)
      .filter((sel) => sel.faces[hit.faceIndex])
      .map((sel) => sel.name);
    setPick({ ...hit, faces, selections });
    setTab("selections");
  };

  const patchOption = (partial: Partial<ForgeOptions>) => {
    setOptions({ ...options, ...partial });
  };

  const runForge = () => {
    if (!original) return;
    setStatus("forging");
    try {
      const result = forgeP3d(original, options);
      const found = diagnose(result.model, options.template);
      setModel(result.model);
      setIssues(found);
      setLog(result.log);
      setFiles(result.files);
      setConfigCpp(result.files.find((f) => f.path.endsWith("config.cpp"))?.text ?? "");
      setModelCfg(result.files.find((f) => f.path.endsWith("model.cfg"))?.text ?? "");
      setForged(true);
      setLodPick(null);
      setStatus("ready");
      setTab("log");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Forge failed.");
    }
  };

  const downloadP3d = () => {
    if (!model) return;
    const bytes = writeP3d(model);
    const name = model.filename.replace(/_mlod/i, "").replace(/\.p3d$/i, "") + "_forged.p3d";
    downloadBytes(bytes, name);
  };

  const downloadPack = () => {
    if (!model) return;
    const packed = (files.length ? files : generateAddonFiles(model, options)).map((f) => {
      if (f.path.endsWith("config.cpp")) return { ...f, text: configCpp };
      if (f.path.endsWith("model.cfg")) return { ...f, text: modelCfg };
      return f;
    });
    const zip = zipAddon(packed);
    downloadBytes(zip, `${options.prefix}_${options.className}.zip`, "application/zip");
  };

  const busy = status === "parsing" || status === "forging";

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 md:px-6">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-md border border-border bg-surface">
              <Layers className="size-4 text-accent" />
            </div>
            <div>
              <p className="font-display text-lg font-semibold tracking-tight">Config Forge</p>
              <p className="text-xs text-muted">STL, OBJ, PLY, glTF or MLOD in — ported P3D and addon pack out</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" disabled={!model} onClick={downloadP3d}>
              <Download className="size-3.5" />
              P3D
            </Button>
            <Button variant="secondary" size="sm" disabled={!model} onClick={downloadPack}>
              <FileCode2 className="size-3.5" />
              Addon zip
            </Button>
            <Button size="sm" disabled={!original || busy} onClick={runForge}>
              {status === "forging" ? <Loader2 className="size-3.5 animate-spin" /> : <Hammer className="size-3.5" />}
              Forge pack
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1440px] gap-4 px-4 py-4 md:px-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="flex flex-col gap-4">
          <section
            className={cn(
              "rounded-xl border border-border bg-surface p-2",
              dragOver && "border-accent",
            )}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files[0];
              if (file) onFile(file);
            }}
          >
            <label className="flex cursor-pointer flex-col items-center gap-3 rounded-lg bg-bg px-4 py-8 text-center">
              <Upload className="size-6 text-accent" />
              <div>
                <p className="text-sm font-medium">Drop a mesh or MLOD</p>
                <p className="mt-1 text-xs text-muted">P3D, STL, OBJ, PLY, OFF, glTF, GLB</p>
              </div>
              <input
                type="file"
                accept=".p3d,.stl,.obj,.ply,.off,.gltf,.glb"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onFile(file);
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="h-auto min-h-11 flex-col py-2 text-xs"
                onClick={() => void ingest(demoRifleStl(), "demo_rifle.stl", "auto", "y")}
              >
                Demo STL
                <span className="font-normal text-subtle">mm rifle block</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="h-auto min-h-11 flex-col py-2 text-xs"
                onClick={() => void loadSample("/samples/qbz191-res5.p3d", "qbz191_fg_f.p3d")}
              >
                QBZ-191 LOD
                <span className="font-normal text-subtle">real MLOD mesh</span>
              </Button>
            </div>
          </section>

          {sourceKind === "mesh" ? (
            <section className="rounded-xl border border-border bg-surface p-4">
              <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted">Source units</p>
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1.5 text-xs text-muted">
                  Units
                  <select
                    value={units}
                    onChange={(e) => reloadMesh(e.target.value as ImportUnits, upAxis)}
                    className="h-11 rounded-md border border-border bg-bg px-2 text-sm text-fg"
                  >
                    <option value="auto">Auto</option>
                    <option value="m">Metres</option>
                    <option value="cm">Centimetres</option>
                    <option value="mm">Millimetres</option>
                    <option value="in">Inches</option>
                  </select>
                </label>
                <label className="grid gap-1.5 text-xs text-muted">
                  Up axis
                  <select
                    value={upAxis}
                    onChange={(e) => reloadMesh(units, e.target.value as UpAxis)}
                    className="h-11 rounded-md border border-border bg-bg px-2 text-sm text-fg"
                  >
                    <option value="y">Y up (Blender, OBJ)</option>
                    <option value="z">Z up (CAD, STL)</option>
                  </select>
                </label>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Changing units rebuilds the MLOD and forges it again. Name OBJ groups bolt, magazine, trigger, zasleh so those selections survive.
              </p>
            </section>
          ) : null}

          <section className="rounded-xl border border-border bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted">Template</p>
            <div className="grid grid-cols-2 gap-1.5">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => applyTemplate(t.id)}
                  className={cn(
                    "rounded-md border px-2 py-2 text-left text-xs transition-colors",
                    options.template === t.id
                      ? "border-accent bg-raised text-fg"
                      : "border-border text-muted hover:text-fg",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              {TEMPLATES.find((t) => t.id === options.template)?.blurb}
            </p>
          </section>

          <section className="rounded-xl border border-border bg-surface p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wider text-muted">Identity</p>
            <div className="grid gap-3">
              <Field label="Class name" value={options.className} onChange={(v) => patchOption({ className: v })} />
              <Field label="Display name" value={options.displayName} onChange={(v) => patchOption({ displayName: v })} />
              <Field label="PBO prefix" value={options.prefix} onChange={(v) => patchOption({ prefix: v })} />
              <Field label="Author" value={options.author} onChange={(v) => patchOption({ author: v })} />
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="Mass kg"
                  value={String(options.massKg)}
                  onChange={(v) => patchOption({ massKg: Number(v) || 0 })}
                />
                <Field
                  label="Magazine class"
                  value={options.magazineName}
                  onChange={(v) => patchOption({ magazineName: v })}
                />
              </div>
            </div>
          </section>

          {model ? (
            <section className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-end justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-muted">Port score</p>
                  <p className="font-display text-3xl font-semibold tabular-nums tracking-tight">
                    {score.score}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Badge tone={score.errors ? "danger" : "ok"}>{score.errors} err</Badge>
                  <Badge tone={score.warns ? "warn" : "muted"}>{score.warns} warn</Badge>
                </div>
              </div>
              <p className="mt-2 truncate font-mono text-xs text-muted">{model.filename}</p>
              <p className="mt-1 text-xs text-subtle">
                {model.lods.length} LODs · {forged ? "forged" : "source"}
              </p>
            </section>
          ) : null}
        </aside>

        <section className="flex min-w-0 flex-col gap-4">
          <div className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <p className="text-xs font-medium uppercase tracking-wider text-muted">Viewport</p>
              <label className="flex min-h-11 items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={showMemory}
                  onChange={(e) => setShowMemory(e.target.checked)}
                  className="size-4 accent-accent"
                />
                Memory points
              </label>
            </div>
            <div className="h-[min(52vh,520px)]">
              <ModelViewer
                key={`${preview?.lodIndex ?? "x"}-${preview?.vertexCount ?? 0}-${showMemory}-${highlight ?? ""}-${memoryHighlight ?? ""}`}
                mesh={preview}
                model={model}
                showMemory={showMemory}
                memoryHighlight={memoryHighlight}
                pickFaces={pick && preview && pick.lodIndex === preview.lodIndex ? pick.faces : null}
                onPick={onMeshPick}
              />
            </div>
          </div>

          <AskPanel
            snapshot={snapshot}
            hasModel={!!model}
            pickLabel={
              pick
                ? `${pick.faces.length} faces at ${pick.x.toFixed(2)}, ${pick.y.toFixed(2)}, ${pick.z.toFixed(2)}${pick.selections.length ? ` · ${pick.selections.slice(0, 3).join(", ")}` : ""}`
                : null
            }
            onApply={applyAssistant}
          />

          {error ? (
            <div className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
              {error}
            </div>
          ) : null}

            {busy && !model ? (
            <div className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" /> Reading mesh…
            </div>
          ) : null}

          <div className="rounded-xl border border-border bg-surface">
            <div className="flex gap-1 overflow-x-auto border-b border-border px-2 py-2">
              {(
                [
                  ["diagnose", "Diagnose"],
                  ["lods", "LODs"],
                  ["selections", "Selections"],
                  ["memory", "Memory"],
                  ["config", "config.cpp"],
                  ["modelcfg", "model.cfg"],
                  ["log", "Forge log"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={cn(
                    "h-11 shrink-0 rounded-md px-3 text-sm transition-colors",
                    tab === id ? "bg-raised text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="max-h-[min(48vh,420px)] overflow-auto p-4">
              {tab === "diagnose" ? <IssueList issues={issues} /> : null}
              {tab === "lods" ? (
                <LodTable lods={lods} active={lodPick} onPick={(i) => setLodPick(i)} />
              ) : null}
              {tab === "selections" ? (
                <SelTable rows={selections} active={highlight} onPick={setHighlight} />
              ) : null}
              {tab === "memory" ? (
                <MemTable rows={memory} active={memoryHighlight} onPick={setMemoryHighlight} />
              ) : null}
              {tab === "config" ? (
                <textarea
                  value={configCpp}
                  onChange={(e) => setConfigCpp(e.target.value)}
                  spellCheck={false}
                  className="min-h-[320px] w-full resize-y rounded-md border border-border bg-bg p-3 font-mono text-xs leading-relaxed text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                />
              ) : null}
              {tab === "modelcfg" ? (
                <textarea
                  value={modelCfg}
                  onChange={(e) => setModelCfg(e.target.value)}
                  spellCheck={false}
                  className="min-h-[320px] w-full resize-y rounded-md border border-border bg-bg p-3 font-mono text-xs leading-relaxed text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                />
              ) : null}
              {tab === "log" ? (
                <ul className="space-y-2 text-sm text-muted">
                  {log.length === 0 ? <li>Forge the pack to see the repair log.</li> : null}
                  {log.map((line, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="font-mono text-subtle">{String(i + 1).padStart(2, "0")}</span>
                      {line}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Input value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) {
    return <p className="text-sm text-muted">Load a P3D to run the porting audit.</p>;
  }
  return (
    <ul className="space-y-2">
      {issues.map((issue) => (
        <li key={issue.id} className="rounded-md border border-border bg-bg p-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium">{issue.title}</p>
            <Badge tone={issue.severity === "error" ? "danger" : issue.severity === "warn" ? "warn" : "muted"}>
              {issue.severity}
            </Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">{issue.detail}</p>
        </li>
      ))}
    </ul>
  );
}

function LodTable({
  lods,
  active,
  onPick,
}: {
  lods: ReturnType<typeof summarizeLods>;
  active: number | null;
  onPick: (i: number) => void;
}) {
  if (!lods.length) return <p className="text-sm text-muted">No LODs.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-muted">
          <tr>
            <th className="pb-2 font-medium">LOD</th>
            <th className="pb-2 font-medium">Points</th>
            <th className="pb-2 font-medium">Faces</th>
            <th className="pb-2 font-medium">Sels</th>
          </tr>
        </thead>
        <tbody>
          {lods.map((lod) => (
            <tr key={lod.index} className="border-t border-border">
              <td className="py-2">
                <button
                  type="button"
                  className={cn("text-left hover:text-accent", active === lod.index && "text-accent")}
                  onClick={() => onPick(lod.index)}
                >
                  {lod.label}
                </button>
              </td>
              <td className="py-2 tabular-nums">{lod.points.toLocaleString()}</td>
              <td className="py-2 tabular-nums">{lod.faces.toLocaleString()}</td>
              <td className="py-2 tabular-nums">{lod.selections}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SelTable({
  rows,
  active,
  onPick,
}: {
  rows: ReturnType<typeof namedSelectionsOf>;
  active: string | null;
  onPick: (name: string) => void;
}) {
  if (!rows.length) return <p className="text-sm text-muted">No named selections on the visual LOD.</p>;
  return (
    <ul className="grid gap-1.5 sm:grid-cols-2">
      {rows.map((s) => (
        <li key={s.name}>
          <button
            type="button"
            onClick={() => onPick(s.name)}
            className={cn(
              "flex w-full items-center justify-between rounded-md border px-3 py-2 text-left",
              active === s.name ? "border-accent bg-raised" : "border-border bg-bg",
            )}
          >
            <span className="truncate font-mono text-xs">{s.name}</span>
            <span className="ml-2 shrink-0 font-mono text-[11px] text-muted">
              {s.pointCount}p / {s.faceCount}f
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function MemTable({
  rows,
  active,
  onPick,
}: {
  rows: ReturnType<typeof memoryPointsOf>;
  active: string | null;
  onPick: (name: string) => void;
}) {
  if (!rows.length) {
    return (
      <p className="text-sm text-muted">
        No Memory LOD yet. Forge the pack to stamp usti hlavne, eye, casing points and animation axes.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-muted">
          <tr>
            <th className="pb-2 font-medium">Name</th>
            <th className="pb-2 font-medium">X</th>
            <th className="pb-2 font-medium">Y</th>
            <th className="pb-2 font-medium">Z</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr
              key={p.name}
              className={cn("cursor-pointer border-t border-border font-mono", active === p.name && "text-accent")}
              onClick={() => onPick(p.name)}
            >
              <td className="py-2">{p.name}</td>
              <td className="py-2 tabular-nums">{p.x.toFixed(3)}</td>
              <td className="py-2 tabular-nums">{p.y.toFixed(3)}</td>
              <td className="py-2 tabular-nums">{p.z.toFixed(3)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
