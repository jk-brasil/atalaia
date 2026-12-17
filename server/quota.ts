/**
 * Controle da cota gratuita de fornecedores (modo sem custo).
 * SerpApi oferece um plano gratuito (padrão: 250 buscas/mês, 50/hora). Com `plan.freeMode` ativo, o SerpApi só é
 * acionado enquanto houver saldo na cota gratuita — nunca gera cobrança. Parte da cota (reservePct) fica reservada
 * para consultas ao Centro de Transparência de Anúncios.
 */
import { all, get, insert } from "./db.ts";
import { getSetting, nowIso, now, freeMode } from "./util.ts";
import { isPaidProvider, getProvider, FREE_TIER_PROVIDERS } from "./providers/index.ts";
export { FREE_TIER_PROVIDERS };

export type QuotaPurpose = "serp" | "transparency" | "enrichment"; // não-SERP usa a reserva

export function recordUsage(provider: string, kind: string, ok = true, ref?: string) {
  insert("api_usage", { provider, kind, at: nowIso(), ok: ok ? 1 : 0, ref: ref || null });
}

const monthStart = () => { const d = now(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

let accountCache: { at: number; data: any; error?: string } | null = null;
/** Consulta a Account API do SerpApi (não consome buscas). Cache de 10 minutos. */
export async function refreshSerpapiAccount(fetchImpl: typeof fetch = fetch, force = false) {
  if (!process.env.SERPAPI_KEY) return null;
  if (!force && accountCache && Date.now() - accountCache.at < 10 * 60000) return accountCache;
  try {
    const r = await fetchImpl(`https://serpapi.com/account.json?api_key=${encodeURIComponent(process.env.SERPAPI_KEY)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j: any = await r.json();
    accountCache = { at: Date.now(), data: {
      planName: j.plan_name ?? null, searchesPerMonth: j.searches_per_month ?? null, planSearchesLeft: j.plan_searches_left ?? null,
      thisMonthUsage: j.this_month_usage ?? null, hourlyLimit: j.account_rate_limit_per_hour ?? null,
    } };
  } catch (e: any) { accountCache = { at: Date.now(), data: null, error: e.message }; }
  return accountCache;
}
export const _resetAccountCache = () => { accountCache = null; };

/** Saldo da cota gratuita. Usa o menor entre o contador local e o saldo informado pela Account API (quando disponível). */
export function serpapiQuota() {
  const q = getSetting("automation").freeQuota;
  const monthly = Math.max(0, Number(q.serpapi) || 0);
  const reserve = Math.round(monthly * (Number(q.reservePct) || 0) / 100);
  const ms = monthStart();
  const used = get<any>("SELECT COUNT(*) n FROM api_usage WHERE provider='serpapi' AND at>=?", [ms]).n;
  const usedBy = Object.fromEntries(all<any>("SELECT kind, COUNT(*) n FROM api_usage WHERE provider='serpapi' AND at>=? GROUP BY kind", [ms]).map((r) => [r.kind, r.n]));
  const hourUsed = get<any>("SELECT COUNT(*) n FROM api_usage WHERE provider='serpapi' AND at>=?", [new Date(now().getTime() - 3600000).toISOString()]).n;
  const acct = accountCache?.data;
  let remaining = Math.max(0, monthly - used);
  if (acct?.planSearchesLeft != null) remaining = Math.min(remaining, Math.max(0, acct.planSearchesLeft));
  return {
    monthly, reserve, used, usedBy, remaining, hourUsed, perHour: Number(q.perHour) || 50,
    serpRemaining: Math.max(0, remaining - reserve), // monitoramento de SERP não consome a reserva
    account: acct || null, accountError: accountCache?.error || null, resetsAt: new Date(Date.UTC(now().getUTCFullYear(), now().getUTCMonth() + 1, 1)).toISOString(),
  };
}

/** Pode consumir `n` buscas da cota gratuita para a finalidade indicada? */
export function freeTierAllows(provider: string, purpose: QuotaPurpose, n = 1): { ok: boolean; reason?: string } {
  if (!FREE_TIER_PROVIDERS.has(provider)) return { ok: false, reason: "Fornecedor sem plano gratuito" };
  const q = serpapiQuota();
  if (q.hourUsed + n > q.perHour) return { ok: false, reason: `Limite horário do plano gratuito (${q.perHour}/h) atingido` };
  const avail = purpose === "serp" ? q.serpRemaining : q.remaining;
  if (n > avail) return { ok: false, reason: `Cota gratuita do mês insuficiente (${avail} restante${purpose === "serp" ? ` fora da reserva de ${q.reserve}` : ""}; necessário ${n})` };
  return { ok: true };
}

/** Motivo de bloqueio no modo sem custo, ou null se pode executar. */
export function freeModeBlock(provider: string, purpose: QuotaPurpose = "serp", n = 1): string | null {
  if (!freeMode() || !isPaidProvider(provider)) return null;
  if (!FREE_TIER_PROVIDERS.has(provider)) return `Modo sem integrações pagas ativo: ${getProvider(provider).label} é um fornecedor pago.`;
  const r = freeTierAllows(provider, purpose, n);
  return r.ok ? null : `Modo sem custo: ${r.reason}. Nada será cobrado — a coleta retoma quando a cota renovar.`;
}

/**
 * Sugere um monitor automático que cabe na cota gratuita: palavras prioritárias × dispositivos × 1 localidade por execução
 * (rodízio estratificado por prioridade), com frequência calculada para consumir ~serpRemaining por mês.
 */
export function freeMonitorPlan(o: { keywords?: number; devices?: string[] } = {}) {
  const q = getSetting("automation").freeQuota;
  const monthly = Math.max(0, Number(q.serpapi) || 0);
  const budget = monthly - Math.round(monthly * (Number(q.reservePct) || 0) / 100);
  const devices = o.devices?.length ? o.devices : ["desktop", "mobile"];
  const kws = all<any>("SELECT id, term, weight FROM keywords WHERE status='active' ORDER BY weight DESC, id LIMIT ?", [Math.max(1, o.keywords ?? 4)]);
  const perRun = Math.max(1, kws.length * devices.length);
  const runsPerMonth = Math.floor(budget / perRun);
  const frequencyMinutes = runsPerMonth > 0 ? Math.ceil((30 * 24 * 60) / runsPerMonth) : null;
  return {
    budget, perRun, runsPerMonth, frequencyMinutes, devices, keywords: kws,
    geo: { mode: "priority", samplePerRun: 1 },
    note: "Uma localidade por execução, em rodízio estratificado por prioridade; horários variam porque a frequência não é múltipla de 24 h. É uma amostra — não representa cobertura nacional.",
  };
}
