"use client";

import { useMemo, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AI_MODELS, DEFAULT_AI_MODEL, askLocalModel, loadLocalModel, webGpuAvailable } from "@/lib/ai/engine";
import type { AiAction } from "@/lib/ai/actions";

type Turn = { role: "user" | "assistant"; text: string; notes?: string[] };

const PROMPTS = [
  "What did I click?",
  "Name the click bolt",
  "Select the muzzle as zasleh",
  "What is wrong with this port?",
];

export function AskPanel({
  snapshot,
  hasModel,
  pickLabel,
  onApply,
}: {
  snapshot: string;
  hasModel: boolean;
  pickLabel?: string | null;
  onApply: (actions: AiAction[]) => string[];
}) {
  const gpu = useMemo(() => webGpuAvailable(), []);
  const [modelId, setModelId] = useState<string>(DEFAULT_AI_MODEL);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ text: string; progress: number } | null>(null);
  const [phase, setPhase] = useState<"idle" | "loading" | "ready" | "asking" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);

  const load = async (id: string) => {
    setPhase("loading");
    setError(null);
    setProgress({ text: "Starting WebLLM…", progress: 0 });
    try {
      await loadLocalModel(id, setProgress);
      setLoaded(id);
      setPhase("ready");
      setProgress(null);
      return true;
    } catch (err) {
      setPhase("error");
      setError(err instanceof Error ? err.message : "WebLLM failed to load.");
      return false;
    }
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || phase === "asking" || phase === "loading") return;
    if (!hasModel) {
      setError("Load a mesh or P3D first so the model has something to edit.");
      return;
    }
    if (loaded !== modelId) {
      const ok = await load(modelId);
      if (!ok) return;
    }
    setDraft("");
    setError(null);
    const history = turns.filter((t) => t.role === "user" || t.role === "assistant");
    setTurns((prev) => [...prev, { role: "user", text: question }]);
    setPhase("asking");
    try {
      const result = await askLocalModel(snapshot, history, question);
      const notes = result.actions.length ? onApply(result.actions) : [];
      setTurns((prev) => [...prev, { role: "assistant", text: result.reply, notes }]);
      setPhase("ready");
    } catch (err) {
      setPhase("ready");
      setError(err instanceof Error ? err.message : "The local model failed.");
    }
  };

  return (
    <section className="flex min-h-[320px] flex-col rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Sparkles className="size-4 text-accent" />
        <p className="text-xs font-medium uppercase tracking-wider text-muted">Ask the model</p>
        <select
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-md border border-border bg-bg px-2 text-xs text-fg"
          aria-label="Local model"
        >
          {AI_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant={loaded === modelId ? "secondary" : "default"}
          disabled={!gpu || phase === "loading" || phase === "asking"}
          onClick={() => void load(modelId)}
        >
          {phase === "loading" ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {loaded === modelId ? "Loaded" : "Load"}
        </Button>
      </div>

      {!gpu ? (
        <p className="px-4 py-3 text-sm text-warn">
          WebGPU is not available here, so the local model cannot run. Use Chrome or Edge on a computer with a GPU.
        </p>
      ) : (
        <p className="px-4 pt-3 text-xs leading-relaxed text-muted">
          {AI_MODELS.find((m) => m.id === modelId)?.hint} Runs in this browser with WebGPU. It can identify a click, name that part, select the muzzle or grip, and edit the P3D. Weights stay on this device.
        </p>
      )}

      {pickLabel ? (
        <p className="px-4 pt-2 font-mono text-[11px] text-accent">Clicked · {pickLabel}</p>
      ) : null}

      {progress ? (
        <div className="px-4 py-2">
          <div className="h-1.5 overflow-hidden rounded-sm bg-bg">
            <div className="h-full bg-accent" style={{ width: `${Math.round(progress.progress * 100)}%` }} />
          </div>
          <p className="mt-1 truncate font-mono text-[11px] text-subtle">{progress.text}</p>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto px-4 py-3">
        {turns.length === 0 ? (
          <div className="flex flex-wrap gap-2">
            {PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="rounded-md border border-border px-3 py-2 text-left text-xs text-muted hover:text-fg"
                onClick={() => void send(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : (
          turns.map((turn, i) => (
            <div key={i} className={turn.role === "user" ? "text-sm text-fg" : "text-sm text-muted"}>
              <p className="text-[11px] uppercase tracking-wider text-subtle">
                {turn.role === "user" ? "You" : "Model"}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed">{turn.text}</p>
              {turn.notes?.length ? (
                <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-accent">
                  {turn.notes.map((note, n) => (
                    <li key={n}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))
        )}
      </div>

      {error ? <p className="px-4 pb-2 text-xs text-danger">{error}</p> : null}

      <form
        className="flex gap-2 border-t border-border p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={hasModel ? "Name this click, select the muzzle, move eye…" : "Import a model first"}
          disabled={!gpu || phase === "loading"}
          className="h-11 min-w-0 flex-1 rounded-md border border-border bg-bg px-3 text-sm text-fg placeholder:text-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        />
        <Button type="submit" disabled={!gpu || !draft.trim() || phase === "loading" || phase === "asking"}>
          {phase === "asking" ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Send
        </Button>
      </form>
    </section>
  );
}
