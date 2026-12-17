import Anthropic from "@anthropic-ai/sdk";
import { get, insert, run } from "./db.ts";
import { getSetting, nowIso, sha256, freeMode } from "./util.ts";

// USD por milhão de tokens (entrada, saída). Atualize em caso de mudança de preço.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5], "claude-fable-5-2": [8, 40],
};

let client: Anthropic | null = null;
export function aiConfigured() { return !!process.env.ANTHROPIC_API_KEY; }
export function aiModel() { return process.env.AI_MODEL || getSetting("ai").model || "claude-opus-5-5"; }
export function monthSpendUsd() {
  return get<any>("SELECT COALESCE(SUM(cost_usd),0) s FROM ai_usage WHERE at >= ?", [nowIso().slice(0, 7) + "-01"]).s;
}
export function aiAvailable() {
  const cfg = getSetting("ai");
  return !freeMode() && aiConfigured() && cfg.enabled && monthSpendUsd() < cfg.monthlyBudgetUsd;
}
export function aiStatus() {
  const cfg = getSetting("ai");
  return { configured: aiConfigured(), enabled: cfg.enabled, model: aiModel(), monthSpendUsd: monthSpendUsd(), monthlyBudgetUsd: cfg.monthlyBudgetUsd, available: aiAvailable(), freeMode: freeMode() };
}

export function recordUsage(feature: string, model: string, usage: any, cached = false) {
  const [pi, po] = PRICES[model] || PRICES["claude-opus-5-5"];
  const inTok = (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0);
  const cost = (inTok * pi + (usage?.cache_read_input_tokens || 0) * pi * 0.05 + (usage?.output_tokens || 0) * po) / 1e6;
  insert("ai_usage", { at: nowIso(), feature, model, input_tokens: inTok, output_tokens: usage?.output_tokens || 0, cost_usd: cost, cached: cached ? 1 : 0 });
}

export function cacheGet(key: string, maxAgeH = 24) {
  const r = get<any>("SELECT * FROM ai_cache WHERE key=?", [key]);
  if (r && Date.now() - new Date(r.created_at).getTime() < maxAgeH * 3600000) return JSON.parse(r.value);
  return null;
}
export function cacheSet(key: string, value: any) {
  run("INSERT INTO ai_cache (key,value,created_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, created_at=excluded.created_at", [key, JSON.stringify(value), nowIso()]);
}
export const cacheKey = (...parts: any[]) => sha256(JSON.stringify(parts));

/** Uma chamada à Messages API com fallback de recusa do lado do servidor, rastreio de custo e limite de orçamento. */
export async function aiMessage(feature: string, params: { system: string; messages: Anthropic.Beta.BetaMessageParam[]; tools?: Anthropic.Beta.BetaTool[]; maxTokens?: number; effort?: "low" | "medium" | "high" }) {
  if (!aiAvailable()) throw new Error("IA indisponível (sem chave, desabilitada ou orçamento mensal atingido).");
  client ||= new Anthropic();
  const model = aiModel();
  const req: any = {
    model, max_tokens: params.maxTokens || 16000, system: params.system, messages: params.messages,
    thinking: { type: "adaptive" }, output_config: { effort: params.effort || "medium" },
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
  };
  if (params.tools?.length) req.tools = params.tools;
  const res = await client.beta.messages.create(req);
  recordUsage(feature, model, res.usage);
  if (res.stop_reason === "refusal") throw new Error("O modelo recusou a solicitação.");
  return res;
}

export const textOf = (res: Anthropic.Beta.BetaMessage) => res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
