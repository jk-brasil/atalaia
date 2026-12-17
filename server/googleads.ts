/**
 * Integração oficial e gratuita com a API do Google Ads (conta própria da marca).
 * Dados oficiais e automáticos das campanhas de marca: parcela de impressões (IS), IS perdida por classificação,
 * CPC, custos por dia/dispositivo/hora/cidade e termos de pesquisa. NÃO revela anúncios de concorrentes:
 * isso continua vindo das fontes de SERP e do relatório de leilão.
 *
 * Requer token de desenvolvedor aprovado pelo Google (gratuito) + OAuth do usuário com acesso à conta.
 * Consultas GAQL pendentes de validação com credenciais reais (ver TASKS.md).
 */
import { all, get, run, tx } from "./db.ts";
import { getSetting, nowIso, now, round, stripAccents } from "./util.ts";
import { canonicalName } from "./providers/real.ts";

type Fetch = typeof fetch;
const env = (k: string) => process.env[k] || "";
export const googleAdsConfigured = () =>
  ["GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_CUSTOMER_ID"].every((k) => !!env(k));
export const googleAdsMissing = () =>
  ["GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_CUSTOMER_ID"].filter((k) => !env(k));
const cid = (s: string) => s.replace(/\D/g, "");
const version = () => env("GOOGLE_ADS_API_VERSION") || "v26";

let tokenCache: { token: string; exp: number } | null = null;
export const _resetGoogleAdsToken = () => { tokenCache = null; };
async function accessToken(f: Fetch) {
  if (tokenCache && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const r = await f("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_ADS_CLIENT_ID"), client_secret: env("GOOGLE_ADS_CLIENT_SECRET"), refresh_token: env("GOOGLE_ADS_REFRESH_TOKEN"), grant_type: "refresh_token" }).toString(),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`OAuth recusado (${r.status}): ${j.error_description || j.error || "sem access_token"}`);
  tokenCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return tokenCache.token;
}

/** Executa GAQL via REST searchStream e devolve as linhas (camelCase, como a API retorna). */
export async function gaql(query: string, f: Fetch = fetch): Promise<any[]> {
  const token = await accessToken(f);
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, "developer-token": env("GOOGLE_ADS_DEVELOPER_TOKEN"), "content-type": "application/json" };
  if (env("GOOGLE_ADS_LOGIN_CUSTOMER_ID")) headers["login-customer-id"] = cid(env("GOOGLE_ADS_LOGIN_CUSTOMER_ID"));
  const r = await f(`https://googleads.googleapis.com/${version()}/customers/${cid(env("GOOGLE_ADS_CUSTOMER_ID"))}/googleAds:searchStream`, { method: "POST", headers, body: JSON.stringify({ query }) });
  const body: any = await r.json().catch(() => null);
  if (!r.ok) {
    const err = Array.isArray(body) ? body[0]?.error : body?.error;
    const detail = err?.details?.[0]?.errors?.[0]?.message || err?.message || `HTTP ${r.status}`;
    throw new Error(`Google Ads API: ${detail}`);
  }
  return (Array.isArray(body) ? body : [body]).flatMap((b: any) => b?.results || []);
}

const micros = (v: any) => (Number(v) || 0) / 1e6;
const share = (v: any) => (v === undefined || v === null || v === "" ? null : round(Number(v), 4));
const DEVICE: Record<string, string> = { DESKTOP: "desktop", MOBILE: "mobile", TABLET: "tablet" };
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export function buildQueries(from: string, to: string, campaignFilter = "") {
  const base = `segments.date BETWEEN '${from}' AND '${to}' AND campaign.advertising_channel_type = 'SEARCH'` + (campaignFilter ? ` AND campaign.name LIKE '%${esc(campaignFilter)}%'` : "");
  return {
    daily: `SELECT segments.date, segments.device, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions,
      metrics.search_impression_share, metrics.search_top_impression_share, metrics.search_absolute_top_impression_share,
      metrics.search_rank_lost_impression_share, metrics.search_budget_lost_impression_share FROM campaign WHERE ${base}`,
    geo: `SELECT segments.date, segments.geo_target_city, metrics.impressions, metrics.clicks, metrics.cost_micros FROM geographic_view
      WHERE ${base} AND geographic_view.location_type = 'LOCATION_OF_PRESENCE'`,
    hourly: `SELECT segments.date, segments.hour, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign WHERE ${base}`,
    terms: `SELECT segments.date, search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros FROM search_term_view WHERE ${base}`,
  };
}

/** Resolve geoTargetConstants/N → município IBGE pelo nome canônico (cache em geo_targets). */
async function resolveGeo(ids: string[], f: Fetch) {
  const missing = ids.filter((id) => !get("SELECT 1 FROM geo_targets WHERE geo_id=?", [id]));
  if (!missing.length) return;
  const index = new Map<string, any>();
  for (const m of all<any>("SELECT ibge, name, uf FROM municipalities")) index.set(stripAccents(canonicalName(m.name, m.uf)).toLowerCase(), m);
  for (let i = 0; i < missing.length; i += 200) {
    const chunk = missing.slice(i, i + 200);
    const rows = await gaql(`SELECT geo_target_constant.id, geo_target_constant.name, geo_target_constant.canonical_name FROM geo_target_constant WHERE geo_target_constant.id IN (${chunk.join(",")})`, f);
    for (const r of rows) {
      const g = r.geoTargetConstant || {};
      const m = index.get(stripAccents(g.canonicalName || "").toLowerCase());
      run("INSERT OR REPLACE INTO geo_targets (geo_id, name, canonical, ibge, uf) VALUES (?,?,?,?,?)", [String(g.id), g.name || null, g.canonicalName || null, m?.ibge ?? null, m?.uf ?? null]);
    }
  }
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Sincroniza o intervalo (padrão: últimos `lookbackDays`; primeira vez: `backfillDays`). Idempotente (upsert). */
export async function syncGoogleAds(o: { from?: string; to?: string; fetchImpl?: Fetch } = {}) {
  if (!googleAdsConfigured()) throw new Error(`Google Ads não configurado: faltam ${googleAdsMissing().join(", ")}`);
  const f = o.fetchImpl || fetch;
  const cfg = getSetting("automation").googleAds;
  const hasData = !!get("SELECT 1 FROM gads_daily WHERE is_demo=0 LIMIT 1");
  const to = o.to || isoDay(new Date(now().getTime() - 86400000));
  const from = o.from || isoDay(new Date(new Date(to).getTime() - ((hasData ? cfg.lookbackDays : cfg.backfillDays) - 1) * 86400000));
  const q = buildQueries(from, to, cfg.campaignFilter || "");
  const [daily, geo, hourly, terms] = [await gaql(q.daily, f), await gaql(q.geo, f), await gaql(q.hourly, f), await gaql(q.terms, f).catch(() => [] as any[])];

  const geoIds = [...new Set(geo.map((r) => String(r.segments?.geoTargetCity || "").split("/").pop()).filter(Boolean))] as string[];
  await resolveGeo(geoIds, f).catch(() => {}); // sem resolução, a cidade fica com o id do Google

  const at = nowIso();
  tx(() => {
    run("DELETE FROM gads_daily WHERE is_demo=0 AND date BETWEEN ? AND ?", [from, to]);
    run("DELETE FROM gads_geo WHERE is_demo=0 AND date BETWEEN ? AND ?", [from, to]);
    run("DELETE FROM gads_hourly WHERE is_demo=0 AND date BETWEEN ? AND ?", [from, to]);
    run("DELETE FROM gads_terms WHERE is_demo=0 AND date BETWEEN ? AND ?", [from, to]);
    for (const r of daily) {
      const m = r.metrics || {};
      run(`INSERT OR REPLACE INTO gads_daily (date,campaign,device,impressions,clicks,cost,conversions,impression_share,top_is,abs_top_is,rank_lost_is,budget_lost_is,is_demo,synced_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?)`, [r.segments.date, r.campaign?.name || "", DEVICE[r.segments.device] || "outro", Number(m.impressions) || 0, Number(m.clicks) || 0, micros(m.costMicros), Number(m.conversions) || 0,
        share(m.searchImpressionShare), share(m.searchTopImpressionShare), share(m.searchAbsoluteTopImpressionShare), share(m.searchRankLostImpressionShare), share(m.searchBudgetLostImpressionShare), at]);
    }
    const geoAgg = new Map<string, any>();
    for (const r of geo) {
      const id = String(r.segments?.geoTargetCity || "").split("/").pop() || "?";
      const k = `${r.segments.date}|${id}`, m = r.metrics || {};
      const cur = geoAgg.get(k) || { date: r.segments.date, id, imp: 0, clk: 0, cost: 0 };
      cur.imp += Number(m.impressions) || 0; cur.clk += Number(m.clicks) || 0; cur.cost += micros(m.costMicros);
      geoAgg.set(k, cur);
    }
    for (const g of geoAgg.values()) {
      const t = get<any>("SELECT * FROM geo_targets WHERE geo_id=?", [g.id]);
      run("INSERT OR REPLACE INTO gads_geo (date,geo_id,city,uf,ibge,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,?,?,?,0,?)", [g.date, g.id, t?.name || `geo ${g.id}`, t?.uf || null, t?.ibge || null, g.imp, g.clk, g.cost, at]);
    }
    const hourAgg = new Map<string, any>();
    for (const r of hourly) {
      const k = `${r.segments.date}|${r.segments.hour}`, m = r.metrics || {};
      const cur = hourAgg.get(k) || { date: r.segments.date, hour: Number(r.segments.hour) || 0, imp: 0, clk: 0, cost: 0 };
      cur.imp += Number(m.impressions) || 0; cur.clk += Number(m.clicks) || 0; cur.cost += micros(m.costMicros);
      hourAgg.set(k, cur);
    }
    for (const h of hourAgg.values()) run("INSERT OR REPLACE INTO gads_hourly (date,hour,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,0,?)", [h.date, h.hour, h.imp, h.clk, h.cost, at]);
    const termAgg = new Map<string, any>();
    for (const r of terms) {
      const term = r.searchTermView?.searchTerm; if (!term) continue;
      const k = `${r.segments.date}|${term}`, m = r.metrics || {};
      const cur = termAgg.get(k) || { date: r.segments.date, term, imp: 0, clk: 0, cost: 0 };
      cur.imp += Number(m.impressions) || 0; cur.clk += Number(m.clicks) || 0; cur.cost += micros(m.costMicros);
      termAgg.set(k, cur);
    }
    for (const t of termAgg.values()) run("INSERT OR REPLACE INTO gads_terms (date,term,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,0,?)", [t.date, t.term.slice(0, 300), t.imp, t.clk, t.cost, at]);

    // Alimenta o modelo financeiro com dados oficiais (fonte google_ads), por dia × dispositivo.
    run("DELETE FROM media_metrics WHERE source='google_ads' AND date BETWEEN ? AND ?", [from, to]);
    run(`INSERT INTO media_metrics (source,date,keyword,uf,device,impressions,clicks,cost,conversions,impression_share,top_impression_share,abs_top_impression_share,imported_at)
      SELECT 'google_ads', date, '*', '*', device, SUM(impressions), SUM(clicks), SUM(cost), SUM(conversions),
        SUM(impression_share*impressions)/NULLIF(SUM(CASE WHEN impression_share IS NOT NULL THEN impressions END),0),
        SUM(top_is*impressions)/NULLIF(SUM(CASE WHEN top_is IS NOT NULL THEN impressions END),0),
        SUM(abs_top_is*impressions)/NULLIF(SUM(CASE WHEN abs_top_is IS NOT NULL THEN impressions END),0), ?
      FROM gads_daily WHERE is_demo=0 AND date BETWEEN ? AND ? GROUP BY date, device`, [at, from, to]);
  });
  return { from, to, daily: daily.length, geo: geo.length, hourly: hourly.length, terms: terms.length };
}

/** Resumo para a interface (oficial; demo separado por is_demo). */
export function googleAdsSummary(o: { days?: number; includeDemo?: boolean } = {}) {
  const hasReal = !!get("SELECT 1 FROM gads_daily WHERE is_demo=0 LIMIT 1");
  const demo = (o.includeDemo ?? !hasReal) ? "" : " AND is_demo=0"; // sem dados reais, mostra a demonstração (rotulada)
  const last = get<any>(`SELECT MAX(date) d FROM gads_daily WHERE 1=1${demo}`)?.d;
  if (!last) return { configured: googleAdsConfigured(), missing: googleAdsMissing(), hasData: false, daily: [], hourly: [], cities: [], terms: [], totals: null, isDemo: false };
  const from = isoDay(new Date(new Date(last).getTime() - ((o.days || 30) - 1) * 86400000));
  const W = `date BETWEEN ? AND ?${demo}`;
  const daily = all<any>(`SELECT date, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conversions,
      SUM(impression_share*impressions)/NULLIF(SUM(CASE WHEN impression_share IS NOT NULL THEN impressions END),0) is_,
      SUM(rank_lost_is*impressions)/NULLIF(SUM(CASE WHEN rank_lost_is IS NOT NULL THEN impressions END),0) rank_lost,
      SUM(budget_lost_is*impressions)/NULLIF(SUM(CASE WHEN budget_lost_is IS NOT NULL THEN impressions END),0) budget_lost,
      SUM(abs_top_is*impressions)/NULLIF(SUM(CASE WHEN abs_top_is IS NOT NULL THEN impressions END),0) abs_top
    FROM gads_daily WHERE ${W} GROUP BY date ORDER BY date`, [from, last]).map((r) => ({ ...r, cpc: r.clicks ? round(r.cost / r.clicks, 2) : null }));
  const hourly = all<any>(`SELECT hour, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost FROM gads_hourly WHERE ${W} GROUP BY hour ORDER BY hour`, [from, last])
    .map((r) => ({ ...r, cpc: r.clicks ? round(r.cost / r.clicks, 2) : null }));
  const cities = all<any>(`SELECT city, uf, ibge, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost FROM gads_geo WHERE ${W} GROUP BY geo_id ORDER BY impressions DESC LIMIT 15`, [from, last]);
  const terms = all<any>(`SELECT term, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost FROM gads_terms WHERE ${W} GROUP BY term ORDER BY impressions DESC LIMIT 15`, [from, last]);
  const t = daily.reduce((a, d) => ({ impressions: a.impressions + d.impressions, clicks: a.clicks + d.clicks, cost: a.cost + d.cost }), { impressions: 0, clicks: 0, cost: 0 });
  const wavg = (k: string) => { const v = daily.filter((d) => d[k] != null); const w = v.reduce((a, d) => a + d.impressions, 0); return w ? round(v.reduce((a, d) => a + d[k] * d.impressions, 0) / w, 4) : null; };
  return {
    configured: googleAdsConfigured(), missing: googleAdsMissing(), hasData: true, from, to: last, daily, hourly, cities, terms,
    isDemo: !!get(`SELECT 1 FROM gads_daily WHERE ${W} AND is_demo=1 LIMIT 1`, [from, last]),
    totals: { ...t, cpc: t.clicks ? round(t.cost / t.clicks, 2) : null, impressionShare: wavg("is_"), rankLost: wavg("rank_lost"), budgetLost: wavg("budget_lost"), absTop: wavg("abs_top") },
  };
}
