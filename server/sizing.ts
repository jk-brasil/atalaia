import { getSetting, round } from "./util.ts";
import { municipalityCount, resolveScope, type GeoScope } from "./geo.ts";

const USD_BRL = Number(process.env.USD_BRL || 5.4);

export function sizing(o: { keywords: number; locations: number; devices: number; runsPerDay: number; provider: string; screenshotShare?: number; newCreativeShare?: number; days?: number; activeDaysPerWeek?: number }) {
  const prov = getSetting("providers")[o.provider] || { costPer1k: 0 };
  const st = getSetting("storage");
  const days = o.days || 30;
  const dayFactor = (o.activeDaysPerWeek ?? 7) / 7;
  const perHourAvg = (o.keywords * o.locations * o.devices * o.runsPerDay) / 24;
  const perDay = o.keywords * o.locations * o.devices * o.runsPerDay * dayFactor;
  const perMonth = perDay * days;
  const shotShare = o.screenshotShare ?? 0.35; // consultas com anúncio de terceiro → screenshot
  const shots = perMonth * shotShare;
  const collectUsd = (perMonth / 1000) * prov.costPer1k + (shots / 1000) * (prov.screenshotCostPer1k || 0);
  const gb = (perMonth * st.avgRawKb + shots * st.avgScreenshotKb) / 1024 / 1024;
  const storageUsd = gb * st.costPerGbMonth; // custo incremental do mês (acumula com a retenção)
  const processingUsd = (perMonth / 1000) * st.processingPer1k;
  const ai = getSetting("ai");
  const newCreatives = perMonth * (o.newCreativeShare ?? 0.0005);
  const aiUsd = ai.semanticWithAi ? newCreatives * 0.004 : 0; // análise semântica só para criativos inéditos (cache por hash)
  const totalUsd = collectUsd + storageUsd + processingUsd + aiUsd;
  const brl = (x: number) => round(x * USD_BRL);
  return {
    queriesPerHour: Math.round(perHourAvg), queriesPerDay: Math.round(perDay), queriesPerMonth: Math.round(perMonth),
    screenshotsPerMonth: Math.round(shots), storageGbPerMonth: round(gb, 1),
    costBRL: { collection: brl(collectUsd), storage: brl(storageUsd), processing: brl(processingUsd), ai: brl(aiUsd), totalMonthly: brl(totalUsd), annual: brl(totalUsd * 12) },
    fxUsdBrl: USD_BRL, provider: o.provider, providerCostPer1kUsd: prov.costPer1k,
    notes: [
      "Custos de fornecedor são estimativas configuráveis (Configurações → Fornecedores); confirme com a proposta comercial.",
      "Armazenamento: custo incremental do mês; o volume acumula conforme a política de retenção.",
      "IA: aplicada somente a criativos inéditos (cache por hash normalizado).",
    ],
  };
}

export function scenarioPresets(keywords = 10, provider = "dataforseo") {
  const total = municipalityCount();
  const pri = resolveScope({ mode: "priority" }).length;
  const presets = [
    { id: "economico", label: "Econômico", desc: "Capitais e principais municípios, 4 rodadas/dia, desktop + mobile.", locations: pri, devices: 2, runsPerDay: 4 },
    { id: "equilibrado", label: "Equilibrado", desc: "Amostra rotativa de 600 municípios a cada 2 horas.", locations: 600, devices: 2, runsPerDay: 12 },
    { id: "intensivo", label: "Intensivo", desc: "Amostra rotativa de 1.500 municípios de hora em hora.", locations: 1500, devices: 2, runsPerDay: 24 },
    { id: "nacional", label: "Cobertura nacional integral", desc: `Todos os ${total.toLocaleString("pt-BR")} municípios, de hora em hora.`, locations: total, devices: 2, runsPerDay: 24 },
  ];
  return presets.map((p) => ({ ...p, keywords, ...sizing({ keywords, locations: p.locations, devices: p.devices, runsPerDay: p.runsPerDay, provider }) }));
}

export function monitorSizing(m: { geo: GeoScope; keyword_ids: number[]; devices: string[]; frequency_minutes: number; hours: number[]; days: number[]; provider: string }) {
  const universe = resolveScope(m.geo).length;
  const locs = m.geo.samplePerRun ? Math.min(universe, m.geo.samplePerRun) : universe;
  const activeHours = m.hours?.length ? m.hours.length : 24;
  const runsPerDay = Math.max(1, Math.floor((activeHours * 60) / Math.max(15, m.frequency_minutes)));
  return { universe, locationsPerRun: locs, runsPerDay, ...sizing({ keywords: m.keyword_ids.length, locations: locs, devices: m.devices.length, runsPerDay, provider: m.provider, activeDaysPerWeek: m.days?.length ?? 7 }) };
}
