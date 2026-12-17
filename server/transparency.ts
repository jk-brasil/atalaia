/**
 * Centro de Transparência de Anúncios do Google (Brasil) via SerpApi (engine google_ads_transparency_center),
 * usando a reserva da cota gratuita. Mostra criativos de texto que um anunciante veiculou (com primeira/última
 * exibição quando informadas) — NÃO informa palavras-chave contratadas nem localidades: um criativo listado não
 * prova lance na marca. Resposta bruta preservada como evidência (raw_json, SHA-256, cadeia).
 */
import { all, get, run } from "./db.ts";
import { getSetting, nowIso } from "./util.ts";
import { storeEvidence } from "./evidence.ts";
import { freeModeBlock, recordUsage } from "./quota.ts";

type Fetch = typeof fetch;
export const transparencyConfigured = () => !!process.env.SERPAPI_KEY;

const ts = (v: any) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return new Date(v * (v < 1e12 ? 1000 : 1)).toISOString();
  const d = new Date(v); return isNaN(+d) ? String(v).slice(0, 40) : d.toISOString();
};
/** Interpretação defensiva: nomes de campos da resposta podem variar. */
export function parseCreatives(json: any) {
  const list: any[] = json?.ad_creatives || json?.creatives || [];
  return list.slice(0, 100).map((c) => ({
    creative_id: String(c.ad_creative_id || c.creative_id || c.id || ""),
    tc_advertiser_id: c.advertiser_id ? String(c.advertiser_id) : null,
    tc_advertiser: c.advertiser || c.advertiser_name || null,
    format: c.format || null,
    target_domain: c.target_domain || c.domain || null,
    first_shown: ts(c.first_shown ?? c.first_shown_datetime),
    last_shown: ts(c.last_shown ?? c.last_shown_datetime),
    days_shown: c.total_days_shown != null ? Number(c.total_days_shown) : null,
    details_link: typeof c.details_link === "string" && c.details_link.startsWith("https://adstransparency.google.com/") ? c.details_link : null,
    image: typeof c.image === "string" && /^https:\/\/[^/]*(googleusercontent|gstatic|googlesyndication)\.com\//.test(c.image) ? c.image : null,
  })).filter((c) => c.creative_id);
}

/** Consulta um anunciante (pelo domínio principal) e grava os criativos. Consome 1 busca da cota gratuita (reserva). */
export async function fetchTransparency(advertiserId: number, o: { fetchImpl?: Fetch } = {}) {
  if (!transparencyConfigured()) throw new Error("SERPAPI_KEY não configurada");
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [advertiserId]);
  if (!adv?.primary_domain) throw new Error("Anunciante sem domínio principal");
  const blocked = freeModeBlock("serpapi", "transparency");
  if (blocked) throw new Error(blocked);
  const cfg = getSetting("automation").transparency;
  const params = new URLSearchParams({ engine: "google_ads_transparency_center", text: adv.primary_domain, region: String(cfg.region || "2076"), creative_format: "text", api_key: process.env.SERPAPI_KEY! });
  const r = await (o.fetchImpl || fetch)(`https://serpapi.com/search.json?${params}`);
  const json: any = await r.json().catch(() => ({}));
  recordUsage("serpapi", "transparency", r.ok && !json.error, String(advertiserId));
  if (!r.ok || (json.error && !/hasn't returned any results/i.test(json.error))) throw new Error(`SerpApi (Transparência): ${json.error || "HTTP " + r.status}`);
  delete json.search_parameters?.api_key;
  const ev = storeEvidence({ kind: "raw_json", data: JSON.stringify(json), mime: "application/json", status: "completa", note: `Centro de Transparência de Anúncios (BR) — consulta "${adv.primary_domain}" via SerpApi` });
  const creatives = parseCreatives(json);
  const at = nowIso();
  for (const c of creatives) {
    run(`INSERT INTO transparency_creatives (advertiser_id, query, creative_id, tc_advertiser_id, tc_advertiser, format, target_domain, first_shown, last_shown, days_shown, details_link, image, fetched_at, evidence_id, is_demo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)
      ON CONFLICT(advertiser_id, creative_id) DO UPDATE SET last_shown=excluded.last_shown, days_shown=excluded.days_shown, fetched_at=excluded.fetched_at, evidence_id=excluded.evidence_id`,
      [advertiserId, adv.primary_domain, c.creative_id, c.tc_advertiser_id, c.tc_advertiser, c.format, c.target_domain, c.first_shown, c.last_shown, c.days_shown, c.details_link, c.image, at, ev.id]);
  }
  return { advertiserId, query: adv.primary_domain, creatives: creatives.length, evidenceId: ev.id };
}

/** Anunciantes concorrentes mais relevantes (maior pontuação de risco), excluindo canais autorizados, irrelevantes e domínios fictícios .example. */
export function transparencyTargets(max: number) {
  return all<any>(`SELECT id, name, primary_domain FROM advertisers WHERE primary_domain IS NOT NULL AND primary_domain NOT LIKE '%.example'
    AND category NOT IN ('anunciante_irrelevante','canal_autorizado') ORDER BY score DESC NULLS LAST LIMIT ?`, [max]);
}

export async function transparencySweep(o: { fetchImpl?: Fetch } = {}) {
  const cfg = getSetting("automation").transparency;
  const out: any[] = [];
  for (const a of transparencyTargets(cfg.maxAdvertisers || 8)) {
    try { out.push(await fetchTransparency(a.id, o)); }
    catch (e: any) { out.push({ advertiserId: a.id, error: e.message }); if (/cota|limite/i.test(e.message)) break; }
  }
  return out;
}

export function transparencyFor(advertiserId: number) {
  return all<any>("SELECT * FROM transparency_creatives WHERE advertiser_id=? ORDER BY COALESCE(last_shown, fetched_at) DESC LIMIT 100", [advertiserId]);
}
