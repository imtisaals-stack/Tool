import { parseAiPayload, type AiAction } from "./actions";

export const AI_MODELS = [
  {
    id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC",
    label: "Qwen 2.5 1.5B",
    hint: "Default. About 1 GB, stays in the browser.",
  },
  {
    id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
    label: "Qwen 2.5 0.5B",
    hint: "Fastest download. Weaker at edits.",
  },
  {
    id: "Qwen2.5-3B-Instruct-q4f16_1-MLC",
    label: "Qwen 2.5 3B",
    hint: "Better at naming parts. About 2 GB.",
  },
  {
    id: "Hermes-3-Llama-3.2-3B-q4f16_1-MLC",
    label: "Hermes 3 3B",
    hint: "Follows instructions more tightly. About 2 GB.",
  },
] as const;

export const DEFAULT_AI_MODEL = AI_MODELS[0].id;

const SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    reply: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          op: { type: "string" },
          name: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
          lod: { type: "string" },
          key: { type: "string" },
          value: { type: "string" },
          template: { type: "string" },
          region: { type: "string" },
          className: { type: "string" },
          displayName: { type: "string" },
          prefix: { type: "string" },
          author: { type: "string" },
          magazineName: { type: "string" },
          mode: { type: "string" },
          index: { type: "number" },
          massKg: { type: "number" },
          x: { type: "number" },
          y: { type: "number" },
          z: { type: "number" },
        },
        required: ["op"],
      },
    },
  },
  required: ["reply", "actions"],
});

const SYSTEM = `You are the local assistant inside Arma Config Forge. The user is porting a 3D model to Arma 3.
You can look at the snapshot and change the open model by returning JSON only.
No markdown. No prose outside the JSON object.

Shape:
{"reply":"one or two sentences","actions":[]}

Actions you may include (use names that appear in the snapshot; rename "to" may be new):
{"op":"highlight","name":"bolt"}
{"op":"highlight_memory","name":"usti hlavne"}
{"op":"show_lod","index":0}
{"op":"rename_selection","from":"group_1","to":"magazine"}
{"op":"delete_selection","name":"junk"}
{"op":"set_property","key":"autocenter","value":"0","lod":"all"}
{"op":"move_memory","name":"eye","x":0,"y":0.1,"z":-0.2,"mode":"set"}
{"op":"set_identity","template":"pistol","className":"my_pistol","displayName":"My Pistol","prefix":"mymod","massKg":0.9}
{"op":"name_picked","name":"bolt"}
{"op":"select_region","region":"muzzle","name":"zasleh"}
{"op":"forge"}

template is one of: weapon, pistol, launcher, magazine, optic, muzzle, vehicle, static.
region is one of: muzzle, stock, grip, top, bottom, front, rear, left, right.
name_picked writes a named selection on the faces the user just clicked (see picked_cluster in the snapshot). If they have not clicked, do not emit name_picked.
select_region finds that part from the shape even when the mesh has no groups, then names it.
move_memory mode "set" places the point's centre at x,y,z in metres. mode "add" offsets it.
When the user asks what a click or part is, highlight it or describe the picked selections and say what it likely is (muzzle, bolt, magazine, sight, stock).
When they ask to select, highlight an existing name, or select_region / name_picked if they want a new selection.
When they ask to modify, include the edit action.
If nothing should change, actions is [].
Arma weapons need memory points usti hlavne (muzzle), konec hlavne (chamber), eye (ironsight), nabojnicestart and nabojniceend (ejection). Named selections bolt, trigger, magazine, zasleh drive model.cfg.`;

type Engine = {
  reload: (modelId: string) => Promise<unknown>;
  interruptGenerate: () => void;
  chat: {
    completions: {
      create: (req: Record<string, unknown>) => Promise<{
        choices?: Array<{ message?: { content?: string | null } }>;
      }>;
    };
  };
};

let engine: Engine | null = null;
let loadedId: string | null = null;
let loading: Promise<Engine> | null = null;

export function webGpuAvailable() {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

export function loadedModelId() {
  return loadedId;
}

export async function loadLocalModel(
  modelId: string,
  onProgress: (progress: { text: string; progress: number }) => void,
) {
  if (typeof window === "undefined") throw new Error("WebLLM only runs in the browser.");
  if (!webGpuAvailable()) {
    throw new Error("WebGPU is missing. Open this page in Chrome or Edge on a machine with a GPU.");
  }
  if (engine && loadedId === modelId) return engine;
  if (loading) return loading;
  loading = (async () => {
    const webllm = await import("@mlc-ai/web-llm");
    const report = (report: { text: string; progress: number }) => onProgress(report);
    if (!engine) {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      engine = (await webllm.CreateWebWorkerMLCEngine(worker, modelId, {
        initProgressCallback: report,
      })) as unknown as Engine;
    } else {
      await engine.reload(modelId);
    }
    loadedId = modelId;
    return engine;
  })();
  try {
    return await loading;
  } catch (err) {
    engine = null;
    loadedId = null;
    throw err;
  } finally {
    loading = null;
  }
}

export async function askLocalModel(
  snapshot: string,
  history: Array<{ role: "user" | "assistant"; text: string }>,
  question: string,
): Promise<{ reply: string; actions: AiAction[] }> {
  if (!engine) throw new Error("Load a local model first.");
  const messages = [
    { role: "system", content: `${SYSTEM}\n\nCURRENT MODEL\n${snapshot}` },
    ...history.slice(-6).map((turn) => ({ role: turn.role, content: turn.text })),
    { role: "user", content: question },
  ];
  const response = await engine.chat.completions.create({
    messages,
    temperature: 0.1,
    max_tokens: 640,
    response_format: { type: "json_object", schema: SCHEMA },
  });
  const text = response.choices?.[0]?.message?.content ?? "";
  return parseAiPayload(text);
}
