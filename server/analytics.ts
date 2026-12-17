import { all, get } from "./db.ts";
import { daysAgo, round, nowIso } from "./util.ts";

export type Filters = {
  from?: string; to?: string; brandId?: number; productIds?: number[]; keywordIds?: number[]; advertiserIds?: number[];
  ufs?: string[]; regions?: string[]; ibge?: number[]; devices?: string[]; hourFrom?: number; hourTo?: number; weekdays?: number[];
  categories?: string[]; partnerStatuses?: string[]; includeDemo?: boolean; terms?: string[];
};

const arr = (v: any) => (v === undefined || v === null || v === "" ? undefined : Array.isArray(v) ? v : String(v).split(","));
export function parseFilters(q: any): Filters {
  const num = (x: any) => (x === undefined || x === "" ? undefined : Number(x));
  return {
    from: q.from || daysAgo(30).slice(0, 10), to: q.to || nowIso().slice(0, 10), brandId: num(q.brandId),
    productIds: arr(q.productIds)?.map(Number), keywordIds: arr(q.keywordIds)?.map(Number), advertiserIds: arr(q.advertiserIds)?.map(Number),
    ufs: arr(q.ufs), regions: arr(q.regions), ibge: arr(q.ibge)?.map(Number), devices: arr(q.devices), hourFrom: num(q.hourFrom), hourTo: num(q.hourTo),
    weekdays: arr(q.weekdays)?.map(Number), categories: arr(q.categories), partnerStatuses: arr(q.partnerStatuses), terms: arr(q.terms),
    includeDemo: q.includeDemo === undefined ? true : q.includeDemo === true || q.includeDemo === "true" || q.includeDemo === "1",
  };
}

function inList(col: string, vals: any[] | undefined, w: string[], p: any[]) {
  if (vals?.length) { w.push(`${col} IN (${vals.map(() => "?").join(",")})`); p.push(...vals); }
}
function hourClause(col: string, f: Filters, w: string[], p: any[]) {
  if (f.hourFrom === undefined && f.hourTo === undefined) return;
  const a = f.hourFrom ?? 0, b = f.hourTo ?? 23;
  if (a <= b) { w.push(`${col} BETWEEN ? AND ?`); p.push(a, b); } else { w.push(`(${col} >= ? OR ${col} <= ?)`); p.push(a, b); }
}
const toEnd = (d: string) => (d.length <= 10 ? d + "T23:59:59.999Z" : d);
const toStart = (d: string) => (d.length <= 10 ? d + "T00:00:00.000Z" : d);

/** WHERE para observações de anúncios (a = ads). */
export function adsWhere(f: Filters, a = "a") {
  const w: string[] = [], p: any[] = [];
  if (f.from) { w.push(`${a}.observed_at >= ?`); p.push(toStart(f.from)); }
  if (f.to) { w.push(`${a}.observed_at <= ?`); p.push(toEnd(f.to)); }
  if (f.brandId) { w.push(`${a}.brand_id = ?`); p.push(f.brandId); }
  inList(`${a}.product_id`, f.productIds, w, p); inList(`${a}.keyword_id`, f.keywordIds, w, p); inList(`${a}.advertiser_id`, f.advertiserIds, w, p);
  inList(`${a}.uf`, f.ufs, w, p); inList(`${a}.region`, f.regions, w, p); inList(`${a}.ibge`, f.ibge, w, p); inList(`${a}.device`, f.devices, w, p);
  inList(`${a}.local_weekday`, f.weekdays, w, p); inList(`${a}.partner_status`, f.partnerStatuses, w, p); inList(`${a}.term`, f.terms, w, p);
  hourClause(`${a}.local_hour`, f, w, p);
  if (f.categories?.length) { w.push(`${a}.advertiser_id IN (SELECT id FROM advertisers WHERE category IN (${f.categories.map(() => "?").join(",")}))`); p.push(...f.categories); }
  if (!f.includeDemo) w.push(`${a}.is_demo = 0`);
  return { sql: w.length ? w.join(" AND ") : "1=1", params: p };
}
/** WHERE para consultas executadas (r = serp_runs) — denominador amostral. */
export function runsWhere(f: Filters, r = "r") {
  const w: string[] = [`${r}.status = 'done'`], p: any[] = [];
  if (f.from) { w.push(`${r}.finished_at >= ?`); p.push(toStart(f.from)); }
  if (f.to) { w.push(`${r}.finished_at <= ?`); p.push(toEnd(f.to)); }
  if (f.brandId) { w.push(`${r}.brand_id = ?`); p.push(f.brandId); }
  inList(`${r}.keyword_id`, f.keywordIds, w, p); inList(`${r}.uf`, f.ufs, w, p); inList(`${r}.region`, f.regions, w, p);
  inList(`${r}.ibge`, f.ibge, w, p); inList(`${r}.device`, f.devices, w, p); inList(`${r}.local_weekday`, f.weekdays, w, p); inList(`${r}.term`, f.terms, w, p);
  if (f.productIds?.length) { w.push(`${r}.keyword_id IN (SELECT id FROM keywords WHERE product_id IN (${f.productIds.map(() => "?").join(",")}))`); p.push(...f.productIds); }
  hourClause(`${r}.local_hour`, f, w, p);
  if (!f.includeDemo) w.push(`${r}.is_demo = 0`);
  return { sql: w.join(" AND "), params: p };
}
export const OCC = "a.is_own = 0 AND COALESCE(a.partner_status,'') NOT IN ('autorizado','irrelevante','proprio')";

export function kpis(f: Filters) {
  const A = adsWhere(f), R = runsWhere(f);
  const runs = get<any>(`SELECT COUNT(*) n, SUM(brand_present) brand, COUNT(DISTINCT ibge) muns, SUM(cost) cost FROM serp_runs r WHERE ${R.sql}`, R.params);
  const occ = get<any>(`SELECT COUNT(*) n, COUNT(DISTINCT a.run_id) runs, COUNT(DISTINCT a.advertiser_id) advs, SUM(a.above_brand) above, SUM(a.explicit_brand_use) explicit FROM ads a WHERE ${A.sql} AND ${OCC}`, A.params);
  const allAds = get<any>(`SELECT COUNT(*) n, SUM(a.is_own) own FROM ads a WHERE ${A.sql}`, A.params);
  const aboveRuns = get<any>(`SELECT COUNT(DISTINCT a.run_id) n FROM ads a WHERE ${A.sql} AND ${OCC} AND a.above_brand=1`, A.params).n;
  const totalAdv = get<any>(`SELECT COUNT(*) n FROM advertisers ${f.includeDemo ? "" : "WHERE is_demo=0"}`).n;
  const critical = get<any>(`SELECT COUNT(*) n FROM advertisers WHERE score>=80 ${f.includeDemo ? "" : "AND is_demo=0"}`).n;
  const pending = get<any>("SELECT COUNT(*) n FROM communications WHERE status IN ('pendente','revisao_juridica','revalidacao','bloqueado_modelo')").n;
  const agreements = get<any>("SELECT COUNT(*) n FROM agreements WHERE status IN ('ativo','possivel_descumprimento')").n;
  const from = toStart(f.from!), to = toEnd(f.to!);
  const recurrences = get<any>("SELECT COUNT(*) n FROM cases WHERE recurrence=1 AND opened_at BETWEEN ? AND ?", [from, to]).n;
  const opened = get<any>("SELECT COUNT(*) n FROM cases WHERE opened_at BETWEEN ? AND ?", [from, to]).n;
  const resolved = get<any>("SELECT COUNT(*) n, AVG(julianday(closed_at)-julianday(opened_at)) days FROM cases WHERE status='resolvido' AND closed_at BETWEEN ? AND ?", [from, to]);
  const n = runs.n || 0;
  return {
    runs: n, municipalitiesSampled: runs.muns || 0, collectionCostUsd: round(runs.cost || 0, 2),
    totalAdvertisers: totalAdv, activeAdvertisers: occ.advs || 0, criticalAdvertisers: critical, occurrences: occ.n || 0,
    incidenceRate: n ? occ.runs / n : 0,
    shareOfVoice: allAds.n ? (allAds.own || 0) / allAds.n : 0,
    topPositionRate: occ.runs ? aboveRuns / occ.runs : 0,
    pressure: n ? (occ.n || 0) / n : 0,
    brandPresence: n ? (runs.brand || 0) / n : 0,
    explicitBrandRate: occ.n ? (occ.explicit || 0) / occ.n : 0,
    pendingCommunications: pending, activeAgreements: agreements, recurrences,
    resolutionRate: opened ? (resolved.n || 0) / opened : 0, avgResolutionDays: resolved.days ? round(resolved.days, 1) : null,
  };
}

export const KPI_DEFS: Record<string, { label: string; def: string; method: string; kind: "amostral" | "oficial" | "estimado" | "operacional" }> = {
  incidenceRate: { label: "Taxa de incidência", def: "Percentual de consultas com ao menos um anúncio não autorizado.", method: "consultas com ocorrência ÷ consultas concluídas no filtro", kind: "amostral" },
  shareOfVoice: { label: "Share of Voice observado", def: "Participação dos anúncios da marca no total de anúncios observados.", method: "anúncios próprios ÷ total de anúncios observados", kind: "amostral" },
  topPositionRate: { label: "Taxa de posição superior", def: "Entre consultas com ocorrência, percentual em que um terceiro ficou acima da marca.", method: "consultas com terceiro acima ÷ consultas com ocorrência", kind: "amostral" },
  pressure: { label: "Pressão competitiva", def: "Média de anúncios não autorizados por consulta.", method: "ocorrências ÷ consultas concluídas", kind: "amostral" },
  coverage: { label: "Cobertura efetiva", def: "Municípios com ao menos uma consulta concluída no período sobre o universo configurado.", method: "municípios amostrados ÷ municípios no escopo ativo", kind: "operacional" },
  extraSpend: { label: "Sobrecusto estimado de mídia", def: "Investimento adicional estimado atribuível à concorrência no leilão.", method: "ΔCPC (dias de alta vs. baixa pressão) × cliques — ver Inteligência Financeira", kind: "estimado" },
  revenueAtRisk: { label: "Receita potencial em risco", def: "Receita associada a cliques potencialmente perdidos, pelo funil configurado.", method: "cliques perdidos × taxas do funil × ticket médio", kind: "estimado" },
};

export function timeseries(f: Filters, bucket: "day" | "week" = "day") {
  const A = adsWhere(f), R = runsWhere(f);
  const fmt = bucket === "day" ? "%Y-%m-%d" : "%Y-W%W";
  const runs = all<any>(`SELECT strftime('${fmt}', r.finished_at) d, COUNT(*) runs, SUM(brand_present) brand FROM serp_runs r WHERE ${R.sql} GROUP BY d`, R.params);
  const occ = all<any>(`SELECT strftime('${fmt}', a.observed_at) d, COUNT(*) occ, COUNT(DISTINCT a.run_id) occRuns, COUNT(DISTINCT a.advertiser_id) advs, SUM(a.above_brand) above FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY d`, A.params);
  const om = new Map(occ.map((o) => [o.d, o]));
  return runs.map((r) => {
    const o = om.get(r.d) || { occ: 0, occRuns: 0, advs: 0, above: 0 };
    return { date: r.d, runs: r.runs, occurrences: o.occ, advertisers: o.advs, incidence: r.runs ? o.occRuns / r.runs : 0, pressure: r.runs ? o.occ / r.runs : 0, brandPresence: r.runs ? r.brand / r.runs : 0 };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

export function rankAdvertisers(f: Filters, limit = 20) {
  const A = adsWhere(f), R = runsWhere(f);
  const runs = get<any>(`SELECT COUNT(*) n FROM serp_runs r WHERE ${R.sql}`, R.params).n || 1;
  return all<any>(`SELECT adv.id, adv.name, adv.primary_domain domain, adv.category, adv.score, adv.score_level, adv.is_demo,
      COUNT(*) occurrences, COUNT(DISTINCT a.run_id) runs, COUNT(DISTINCT a.uf) ufs, COUNT(DISTINCT a.ibge) muns,
      SUM(a.above_brand) above, SUM(a.explicit_brand_use) explicit, MIN(a.position) best_position, MAX(a.observed_at) last_seen
    FROM ads a JOIN advertisers adv ON adv.id=a.advertiser_id WHERE ${A.sql} AND ${OCC}
    GROUP BY adv.id ORDER BY runs DESC LIMIT ?`, [...A.params, limit]).map((r) => ({ ...r, incidence: r.runs / runs }));
}

export function rankKeywords(f: Filters, limit = 30) {
  const A = adsWhere(f), R = runsWhere(f);
  const runs = all<any>(`SELECT r.term, COUNT(*) n, SUM(brand_present) brand FROM serp_runs r WHERE ${R.sql} GROUP BY r.term`, R.params);
  const occ = all<any>(`SELECT a.term, COUNT(*) occ, COUNT(DISTINCT a.run_id) occRuns, COUNT(DISTINCT a.advertiser_id) advs, SUM(a.above_brand) above FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY a.term`, A.params);
  const om = new Map(occ.map((o) => [o.term, o]));
  return runs.map((r) => { const o = om.get(r.term) || { occ: 0, occRuns: 0, advs: 0, above: 0 }; return { term: r.term, runs: r.n, occurrences: o.occ, advertisers: o.advs, incidence: o.occRuns / r.n, pressure: o.occ / r.n, brandPresence: r.brand / r.n }; })
    .sort((a, b) => b.pressure - a.pressure).slice(0, limit);
}

export function geo(f: Filters, level: "uf" | "municipio" = "uf") {
  const A = adsWhere(f), R = runsWhere(f);
  const key = level === "uf" ? "uf" : "ibge";
  const runs = all<any>(`SELECT r.${key} k, COUNT(*) n FROM serp_runs r WHERE ${R.sql} GROUP BY k`, R.params);
  const occ = all<any>(`SELECT a.${key} k, COUNT(*) occ, COUNT(DISTINCT a.run_id) occRuns, COUNT(DISTINCT a.advertiser_id) advs FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY k`, A.params);
  const om = new Map(occ.map((o) => [o.k, o]));
  const names = level === "uf" ? new Map(all<any>("SELECT uf k, name, region FROM states").map((s) => [s.k, s])) : new Map(all<any>(`SELECT ibge k, name, uf, lat, lon FROM municipalities WHERE ibge IN (${runs.map((r) => r.k).join(",") || 0})`).map((s) => [s.k, s]));
  return runs.map((r) => { const o = om.get(r.k) || { occ: 0, occRuns: 0, advs: 0 }; return { key: r.k, ...(names.get(r.k) || {}), runs: r.n, occurrences: o.occ, advertisers: o.advs, incidence: o.occRuns / r.n, pressure: o.occ / r.n }; })
    .sort((a, b) => b.incidence - a.incidence);
}

export function hourWeekMatrix(f: Filters) {
  const A = adsWhere(f), R = runsWhere(f);
  const runs = all<any>(`SELECT local_weekday w, local_hour h, COUNT(*) n FROM serp_runs r WHERE ${R.sql} GROUP BY w,h`, R.params);
  const occ = all<any>(`SELECT a.local_weekday w, a.local_hour h, COUNT(DISTINCT a.run_id) n, COUNT(*) occ FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY w,h`, A.params);
  const om = new Map(occ.map((o) => [`${o.w}-${o.h}`, o]));
  return runs.map((r) => { const o = om.get(`${r.w}-${r.h}`); return { weekday: r.w, hour: r.h, runs: r.n, incidence: o ? o.n / r.n : 0, occurrences: o?.occ || 0 }; });
}

export function byDimension(f: Filters, dim: "device" | "product" | "region" | "category" | "partner_status") {
  const A = adsWhere(f), R = runsWhere(f);
  if (dim === "category") return all<any>(`SELECT adv.category k, COUNT(*) occurrences, COUNT(DISTINCT a.advertiser_id) advertisers FROM ads a JOIN advertisers adv ON adv.id=a.advertiser_id WHERE ${A.sql} AND a.is_own=0 GROUP BY k ORDER BY occurrences DESC`, A.params);
  if (dim === "partner_status") return all<any>(`SELECT a.partner_status k, COUNT(*) occurrences, COUNT(DISTINCT a.advertiser_id) advertisers FROM ads a WHERE ${A.sql} AND a.is_own=0 GROUP BY k ORDER BY occurrences DESC`, A.params);
  if (dim === "product") {
    const runs = all<any>(`SELECT COALESCE(p.name,'Institucional') k, COUNT(*) n FROM serp_runs r LEFT JOIN keywords kw ON kw.id=r.keyword_id LEFT JOIN products p ON p.id=kw.product_id WHERE ${R.sql} GROUP BY k`, R.params);
    const occ = all<any>(`SELECT COALESCE(p.name,'Institucional') k, COUNT(*) occ, COUNT(DISTINCT a.run_id) occRuns FROM ads a LEFT JOIN products p ON p.id=a.product_id WHERE ${A.sql} AND ${OCC} GROUP BY k`, A.params);
    const om = new Map(occ.map((o) => [o.k, o]));
    return runs.map((r) => ({ k: r.k, runs: r.n, occurrences: om.get(r.k)?.occ || 0, incidence: (om.get(r.k)?.occRuns || 0) / r.n }));
  }
  const col = dim;
  const runs = all<any>(`SELECT r.${col} k, COUNT(*) n FROM serp_runs r WHERE ${R.sql} GROUP BY k`, R.params);
  const occ = all<any>(`SELECT a.${col} k, COUNT(*) occ, COUNT(DISTINCT a.run_id) occRuns FROM ads a WHERE ${A.sql} AND ${OCC} GROUP BY k`, A.params);
  const om = new Map(occ.map((o) => [o.k, o]));
  return runs.map((r) => ({ k: r.k, runs: r.n, occurrences: om.get(r.k)?.occ || 0, incidence: (om.get(r.k)?.occRuns || 0) / r.n }));
}

export function explore(f: Filters, opts: { limit?: number; offset?: number; sort?: string; dir?: string; q?: string; onlyOccurrences?: boolean } = {}) {
  const A = adsWhere(f);
  const sorts: Record<string, string> = { observed_at: "a.observed_at", position: "a.position", advertiser: "adv.name", term: "a.term", uf: "a.uf" };
  const order = `${sorts[opts.sort || "observed_at"] || "a.observed_at"} ${opts.dir === "asc" ? "ASC" : "DESC"}`;
  const extra: string[] = [];
  const p = [...A.params];
  if (opts.onlyOccurrences !== false) extra.push(OCC);
  if (opts.q) { extra.push("(a.title LIKE ? OR a.description LIKE ? OR a.domain LIKE ? OR adv.name LIKE ?)"); const like = `%${opts.q}%`; p.push(like, like, like, like); }
  const where = [A.sql, ...extra].join(" AND ");
  const total = get<any>(`SELECT COUNT(*) n FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id WHERE ${where}`, p).n;
  const rows = all<any>(`SELECT a.id, a.observed_at, a.term, a.uf, a.ibge, m.name municipality, a.device, a.position, a.block, a.title, a.description, a.display_url, a.domain,
      a.explicit_brand_use, a.above_brand, a.partner_status, a.run_id, a.local_hour, a.is_demo, adv.id advertiser_id, adv.name advertiser, adv.category, r.capture_status, r.tz,
      (SELECT e.id FROM evidence e WHERE e.run_id=a.run_id AND e.kind IN ('screenshot_page','html_render') ORDER BY e.id LIMIT 1) shot_id
    FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id LEFT JOIN municipalities m ON m.ibge=a.ibge LEFT JOIN serp_runs r ON r.id=a.run_id
    WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, [...p, Math.min(opts.limit || 50, 5000), opts.offset || 0]);
  return { total, rows };
}

/** Biblioteca de anúncios: criativos únicos (por hash normalizado) com primeira/última aparição. */
export function adLibrary(f: Filters, q?: string) {
  const A = adsWhere(f);
  const p = [...A.params];
  let extra = "";
  if (q) { extra = " AND (a.title LIKE ? OR a.description LIKE ?)"; p.push(`%${q}%`, `%${q}%`); }
  return all<any>(`SELECT a.ad_hash, a.title, a.description, a.display_url, a.domain, adv.id advertiser_id, adv.name advertiser, a.semantic,
      COUNT(*) appearances, MIN(a.observed_at) first_seen, MAX(a.observed_at) last_seen, COUNT(DISTINCT a.uf) ufs, GROUP_CONCAT(DISTINCT a.term) terms
    FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id WHERE ${A.sql} AND a.is_own=0 ${extra}
    GROUP BY a.ad_hash ORDER BY last_seen DESC LIMIT 300`, p).map((r) => ({ ...r, semantic: r.semantic ? JSON.parse(r.semantic) : null }));
}

/** Insights comparando período atual vs. período anterior equivalente, normalizando pela quantidade de consultas (controle de cobertura). */
export function insights(f: Filters, days = 7) {
  const end = f.to ? new Date(toEnd(f.to)) : new Date();
  const curFrom = new Date(end.getTime() - days * 86400000);
  const prevFrom = new Date(curFrom.getTime() - days * 86400000);
  const base = { ...f };
  const cur = { ...base, from: curFrom.toISOString(), to: end.toISOString() };
  const prev = { ...base, from: prevFrom.toISOString(), to: curFrom.toISOString() };
  const rc = get<any>(`SELECT COUNT(*) n FROM serp_runs r WHERE ${runsWhere(cur).sql}`, runsWhere(cur).params).n;
  const rp = get<any>(`SELECT COUNT(*) n FROM serp_runs r WHERE ${runsWhere(prev).sql}`, runsWhere(prev).params).n;
  const per = (ff: Filters) => {
    const A = adsWhere(ff);
    return new Map(all<any>(`SELECT a.advertiser_id id, adv.name, COUNT(DISTINCT a.run_id) runs, GROUP_CONCAT(DISTINCT a.uf) ufs FROM ads a JOIN advertisers adv ON adv.id=a.advertiser_id WHERE ${A.sql} AND ${OCC} GROUP BY a.advertiser_id`, A.params).map((r) => [r.id, r]));
  };
  const c = per(cur), p = per(prev);
  const out: any[] = [];
  const period = `${curFrom.toLocaleDateString("pt-BR")} a ${end.toLocaleDateString("pt-BR")}`;
  const basePeriod = `${prevFrom.toLocaleDateString("pt-BR")} a ${curFrom.toLocaleDateString("pt-BR")}`;
  if (!rc || !rp) return { period, basePeriod, runsCurrent: rc, runsPrevious: rp, items: [], note: "Amostra insuficiente em um dos períodos para comparação." };
  for (const [id, x] of c) {
    const y = p.get(id);
    const ic = x.runs / rc, ip = y ? y.runs / rp : 0;
    const newUfs = (x.ufs || "").split(",").filter((u: string) => u && !(y?.ufs || "").split(",").includes(u));
    const adv = get<any>("SELECT score, score_level FROM advertisers WHERE id=?", [id]);
    const lastHist = all<any>("SELECT level, at FROM score_history WHERE advertiser_id=? AND at<=? ORDER BY at DESC LIMIT 1", [id, curFrom.toISOString()])[0];
    if (!y && x.runs >= 3) out.push({ type: "novo", advertiserId: id, severity: "media", text: `${x.name} passou a ser observado: ${x.runs} consultas com aparição (${(ic * 100).toFixed(1)}% de incidência) em ${period}.`, data: { runsCurrent: x.runs, baseRuns: rc } });
    else if (y && ip > 0 && (ic - ip) / ip >= 0.25 && x.runs >= 5) {
      const parts = [`aumentou em ${Math.round(((ic - ip) / ip) * 100)}% sua incidência observada (${(ip * 100).toFixed(1)}% → ${(ic * 100).toFixed(1)}%)`];
      if (newUfs.length) parts.push(`apareceu em ${newUfs.length} novo(s) estado(s) (${newUfs.join(", ")})`);
      if (lastHist && adv?.score_level && lastHist.level !== adv.score_level) parts.push(`passou de impacto ${lastHist.level.toLowerCase()} para ${adv.score_level.toLowerCase()}`);
      out.push({ type: "crescimento", advertiserId: id, severity: ic - ip > 0.1 ? "alta" : "media", text: `Nos últimos ${days} dias, ${x.name} ${parts.join(", ")}.`, data: { incidenceCurrent: ic, incidencePrevious: ip, runsCurrent: rc, runsPrevious: rp, newUfs } });
    } else if (newUfs.length >= 2) out.push({ type: "expansao", advertiserId: id, severity: "media", text: `${x.name} expandiu presença para ${newUfs.join(", ")} nos últimos ${days} dias.`, data: { newUfs } });
  }
  for (const [id, y] of p) if (!c.has(id) && y.runs >= 5) out.push({ type: "queda", advertiserId: id, severity: "baixa", text: `${y.name} não foi observado em ${period} (antes: ${y.runs} consultas com aparição). Ausência amostral não comprova regularização.`, data: { runsPrevious: y.runs } });
  return { period, basePeriod, runsCurrent: rc, runsPrevious: rp, items: out.sort((a, b) => ["alta", "media", "baixa"].indexOf(a.severity) - ["alta", "media", "baixa"].indexOf(b.severity)), note: "Incidência = consultas com aparição ÷ consultas concluídas em cada período (controla diferenças de volume amostral)." };
}

export function coverage(f: Filters) {
  const R = runsWhere(f);
  const active = all<any>("SELECT geo FROM monitors WHERE status='active'");
  const universe = new Set<number>();
  // universo configurado (para cobertura municipal) — resolvido no módulo geo
  return { runsByStatus: all<any>(`SELECT status, COUNT(*) n FROM serp_runs WHERE scheduled_for >= ? GROUP BY status`, [toStart(f.from!)]), sampled: get<any>(`SELECT COUNT(DISTINCT ibge) n, COUNT(DISTINCT uf) ufs FROM serp_runs r WHERE ${R.sql}`, R.params), activeMonitors: active.length, universe: universe.size };
}
