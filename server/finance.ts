import { all, get } from "./db.ts";
import { getSetting, round, clamp } from "./util.ts";
import { adsWhere, runsWhere, OCC, type Filters } from "./analytics.ts";

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; };
function seeded(seed = 42) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296); }

/** Modelo financeiro defensável:
 * 1) Pressão diária observada (amostra) × métricas oficiais diárias (Google Ads) para os termos de marca.
 * 2) Dias divididos em tercis de pressão; ΔCPC e ΔCTR = diferença das medianas (alta − baixa pressão), com intervalo por bootstrap.
 * 3) Sem dados suficientes, usa elasticidades configuráveis (premissa explícita, confiança baixa).
 * 4) Funil comercial configurável converte cliques perdidos em leads → MQL → SQL → oportunidades → receita/ARR.
 * 5) Alocação entre anunciantes por participação na pressão ponderada (soma = 100%, sem dupla contagem).
 * Correlação não implica causalidade: os valores são estimativas, sempre acompanhadas de premissas e limitações. */
export function financialModel(f: Filters) {
  const cfg = getSetting("finance");
  const R = runsWhere(f), A = adsWhere(f);
  const mm = mediaWhere(f);
  const media = all<any>(`SELECT date, SUM(impressions) imp, SUM(clicks) clk, SUM(cost) cost, SUM(conversions) conv, AVG(impression_share) is_, AVG(top_impression_share) top_is
    FROM media_metrics WHERE ${mm.sql} GROUP BY date ORDER BY date`, mm.params);
  const runsDaily = all<any>(`SELECT substr(r.finished_at,1,10) d, COUNT(*) n FROM serp_runs r WHERE ${R.sql} GROUP BY d`, R.params);
  const occDaily = all<any>(`SELECT substr(a.observed_at,1,10) d, COUNT(*) occ, SUM(a.above_brand) above FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY d`, A.params);
  const om = new Map(occDaily.map((o) => [o.d, o]));
  const pressure = new Map(runsDaily.map((r) => [r.d, { p: (om.get(r.d)?.occ || 0) / r.n, above: (om.get(r.d)?.above || 0) / r.n, runs: r.n }]));
  const tot = media.reduce((a, m) => ({ imp: a.imp + (m.imp || 0), clk: a.clk + (m.clk || 0), cost: a.cost + (m.cost || 0), conv: a.conv + (m.conv || 0) }), { imp: 0, clk: 0, cost: 0, conv: 0 });
  const avgPressure = runsDaily.length ? [...pressure.values()].reduce((a, x) => a + x.p * x.runs, 0) / runsDaily.reduce((a, r) => a + r.n, 0) : 0;
  const avgAbove = runsDaily.length ? [...pressure.values()].reduce((a, x) => a + x.above * x.runs, 0) / runsDaily.reduce((a, r) => a + r.n, 0) : 0;
  const cpc = tot.clk ? tot.cost / tot.clk : cfg.defaultCpc;
  const ctr = tot.imp ? tot.clk / tot.imp : null;

  const joined = media.filter((m) => pressure.has(m.date) && m.clk > 0 && m.imp > 0).map((m) => ({ date: m.date, cpc: m.cost / m.clk, ctr: m.clk / m.imp, clk: m.clk, imp: m.imp, ...pressure.get(m.date)! }));
  const sorted = [...joined].sort((a, b) => a.p - b.p);
  const t = Math.floor(sorted.length / 3);
  const low = sorted.slice(0, t), high = sorted.slice(sorted.length - t);
  let method: "observado" | "premissa" = "premissa";
  let dCpc: number[] = [], dCtr: number[] = [];
  const limitations: string[] = [];
  if (t >= cfg.minDaysPerGroup) {
    method = "observado";
    const rnd = seeded();
    for (let i = 0; i < 400; i++) {
      const sample = (arr: any[]) => arr.map(() => arr[Math.floor(rnd() * arr.length)]);
      const L = sample(low), H = sample(high);
      dCpc.push(Math.max(0, median(H.map((x) => x.cpc)) - median(L.map((x) => x.cpc))));
      dCtr.push(Math.max(0, median(L.map((x) => x.ctr)) - median(H.map((x) => x.ctr))));
    }
  } else {
    limitations.push(`Dias com dados oficiais e amostra simultâneos insuficientes (${joined.length}; mínimo ${cfg.minDaysPerGroup * 3}). Utilizadas elasticidades configuradas.`);
    const base = cpc * cfg.fallbackCpcUpliftPerCompetitor * avgPressure;
    const baseCtr = (ctr ?? 0.08) * cfg.fallbackCtrLossPerCompetitorAbove * avgAbove * 3;
    const fac = cfg.scenarioFactors;
    dCpc = [base * fac.conservador, base * fac.provavel, base * fac.otimista];
    dCtr = [baseCtr * fac.conservador, baseCtr * fac.provavel, baseCtr * fac.otimista];
  }
  if (!media.length) limitations.push("Sem métricas oficiais do Google Ads no período: importe dados (Configurações → Integrações) para estimar valores monetários.");
  limitations.push("Métricas de pressão são amostrais (consultas geolocalizadas), não leilões completos.", "Diferenças podem refletir sazonalidade, orçamento, lances e qualidade do anúncio; não há atribuição causal automática.");

  const pick = (xs: number[], s: "conservador" | "provavel" | "otimista") => method === "observado" ? pct(xs, s === "conservador" ? 0.1 : s === "provavel" ? 0.5 : 0.9) : xs[s === "conservador" ? 0 : s === "provavel" ? 1 : 2];
  const highShareClicks = method === "observado" ? high.reduce((a, x) => a + x.clk, 0) / Math.max(1, joined.reduce((a, x) => a + x.clk, 0)) : 1;
  const scenarios = (["conservador", "provavel", "otimista"] as const).map((s) => {
    const overCpc = pick(dCpc, s), ctrLoss = pick(dCtr, s);
    const extraSpend = media.length ? overCpc * tot.clk * (method === "observado" ? clamp(highShareClicks * 1.5, 0, 1) : 1) : 0;
    const lostClicks = media.length ? Math.min(tot.imp * ctrLoss, tot.clk * 0.6) : 0;
    const leads = lostClicks * cfg.leadRate, mqls = leads * cfg.mqlRate, sqls = mqls * cfg.sqlRate, opps = sqls * cfg.oppRate, won = opps * cfg.winRate;
    return { scenario: s, overCpc: round(overCpc, 3), extraSpend: round(extraSpend), lostClicks: Math.round(lostClicks), leads: round(leads, 1), mqls: round(mqls, 1), sqls: round(sqls, 1), opportunities: round(opps, 1), won: round(won, 2), revenueAtRisk: round(won * cfg.avgTicket), arrAtRisk: round(won * cfg.avgArr) };
  });
  const confidence = !media.length ? "baixa" : method === "observado" && joined.length >= 30 ? "alta" : method === "observado" ? "média" : "baixa";
  return {
    method, confidence, period: { from: f.from, to: f.to },
    observed: { runs: runsDaily.reduce((a, r) => a + r.n, 0), avgPressure: round(avgPressure, 3), avgAboveRate: round(avgAbove, 3), daysWithBoth: joined.length },
    official: { impressions: tot.imp, clicks: tot.clk, cost: round(tot.cost), conversions: round(tot.conv, 1), cpc: round(cpc, 2), ctr: ctr === null ? null : round(ctr, 4), impressionShare: media.length ? round(avg(media.map((m) => m.is_)), 3) : null, topImpressionShare: media.length ? round(avg(media.map((m) => m.top_is)), 3) : null, hasData: media.length > 0 },
    calculated: method === "observado" ? { lowPressureDays: low.length, highPressureDays: high.length, cpcLow: round(median(low.map((x) => x.cpc)), 2), cpcHigh: round(median(high.map((x) => x.cpc)), 2), ctrLow: round(median(low.map((x) => x.ctr)), 4), ctrHigh: round(median(high.map((x) => x.ctr)), 4) } : null,
    scenarios,
    assumptions: cfg,
    formulas: [
      "ΔCPC = mediana(CPC | dias de alta pressão) − mediana(CPC | dias de baixa pressão); intervalo P10–P90 por bootstrap (400 reamostragens)",
      "Investimento adicional = ΔCPC × cliques nos períodos de pressão",
      "Cliques potencialmente perdidos = impressões × ΔCTR (limitado a 60% dos cliques)",
      "Leads = cliques perdidos × taxa de lead; MQL = leads × taxa MQL; SQL = MQL × taxa SQL; Oportunidades = SQL × taxa de oportunidade",
      "Receita em risco = oportunidades × taxa de fechamento × ticket médio; ARR em risco = negócios × ARR médio",
      "Alocação por anunciante = participação na pressão ponderada (acima da marca ×1,5; uso explícito ×1,2), soma = 100%",
    ],
    limitations,
    series: joined.map((j) => ({ date: j.date, cpc: round(j.cpc, 2), ctr: round(j.ctr, 4), pressure: round(j.p, 3) })),
  };
}
const avg = (xs: number[]) => { const v = xs.filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };

function mediaWhere(f: Filters) {
  const w: string[] = [], p: any[] = [];
  if (f.from) { w.push("date >= ?"); p.push(f.from.slice(0, 10)); }
  if (f.to) { w.push("date <= ?"); p.push(f.to.slice(0, 10)); }
  if (f.productIds?.length) { w.push(`product_id IN (${f.productIds.map(() => "?").join(",")})`); p.push(...f.productIds); }
  if (f.terms?.length) { w.push(`keyword IN (${f.terms.map(() => "?").join(",")})`); p.push(...f.terms); }
  if (!f.includeDemo) w.push("source != 'demo'");
  return { sql: w.length ? w.join(" AND ") : "1=1", params: p };
}

/** Distribui o impacto total entre segmentos pela pressão ponderada — evita dupla contagem. */
export function allocate(f: Filters, dim: "advertiser" | "term" | "uf" | "device" | "local_hour" | "product" | "region") {
  const A = adsWhere(f);
  const col = dim === "advertiser" ? "a.advertiser_id" : dim === "product" ? "a.product_id" : `a.${dim}`;
  const rows = all<any>(`SELECT ${col} k, SUM((CASE WHEN a.above_brand=1 THEN 1.5 ELSE 1 END) * (CASE WHEN a.explicit_brand_use=1 THEN 1.2 ELSE 1 END)) w, COUNT(*) n
    FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY k`, A.params);
  const total = rows.reduce((a, r) => a + r.w, 0) || 1;
  const model = financialModel(f);
  const prob = model.scenarios.find((s) => s.scenario === "provavel")!;
  const names = dim === "advertiser" ? new Map(all<any>("SELECT id, name FROM advertisers").map((a) => [a.id, a.name])) : dim === "product" ? new Map(all<any>("SELECT id, name FROM products").map((a) => [a.id, a.name])) : null;
  return rows.map((r) => ({ key: r.k, label: names ? names.get(r.k) || "Institucional" : r.k, occurrences: r.n, share: r.w / total, extraSpend: round(prob.extraSpend * (r.w / total)), revenueAtRisk: round(prob.revenueAtRisk * (r.w / total)), arrAtRisk: round(prob.arrAtRisk * (r.w / total)) }))
    .sort((a, b) => b.share - a.share);
}

/** Economia estimada após intervenções: queda de incidência dos anunciantes notificados (antes vs. depois do primeiro envio),
 * valorada pelo impacto médio por ponto de incidência. Comparação antes/depois, não causalidade comprovada. */
export function interventions(f: Filters) {
  const rows = all<any>(`SELECT c.id case_id, c.advertiser_id, adv.name, MIN(cm.sent_at) first_sent, c.status FROM cases c JOIN advertisers adv ON adv.id=c.advertiser_id
    JOIN communications cm ON cm.case_id=c.id AND cm.status IN ('enviado','simulado') GROUP BY c.id`);
  const alloc = new Map(allocate(f, "advertiser").map((a) => [a.key, a]));
  const out = rows.map((r) => {
    const before = { ...f, from: new Date(new Date(r.first_sent).getTime() - 30 * 86400000).toISOString(), to: r.first_sent };
    const after = { ...f, from: r.first_sent, to: new Date(Math.min(Date.now(), new Date(r.first_sent).getTime() + 30 * 86400000)).toISOString() };
    const inc = (ff: Filters) => {
      const R = runsWhere(ff), A = adsWhere({ ...ff, advertiserIds: [r.advertiser_id] });
      const n = get<any>(`SELECT COUNT(*) n FROM serp_runs r WHERE ${R.sql}`, R.params).n;
      const o = get<any>(`SELECT COUNT(DISTINCT a.run_id) n FROM ads a WHERE ${A.sql} AND ${OCC}`, A.params).n;
      return { runs: n, incidence: n ? o / n : 0 };
    };
    const b = inc(before), a = inc(after);
    const reduction = b.incidence > 0 ? Math.max(0, (b.incidence - a.incidence) / b.incidence) : 0;
    const monthlyImpact = alloc.get(r.advertiser_id)?.extraSpend || 0;
    return { caseId: r.case_id, advertiserId: r.advertiser_id, advertiser: r.name, firstSent: r.first_sent, status: r.status, before: b, after: a, reduction: round(reduction, 3), estimatedSavings: round(monthlyImpact * reduction), sufficient: b.runs >= 20 && a.runs >= 20 };
  });
  const savings = out.filter((o) => o.sufficient).reduce((s, o) => s + o.estimatedSavings, 0);
  const cfg = getSetting("finance");
  const months = Math.max(1, (new Date(f.to!).getTime() - new Date(f.from!).getTime()) / (30 * 86400000));
  return { items: out, savings: round(savings), platformCost: round(cfg.platformMonthlyCost * months), roi: cfg.platformMonthlyCost ? round(savings / (cfg.platformMonthlyCost * months), 2) : null };
}
