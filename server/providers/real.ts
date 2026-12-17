import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db.ts";
import { normalizeDomain, stripAccents, getSetting } from "../util.ts";
import { ProviderError, type SerpProvider, type SerpQuery, type SerpResult, type ObservedAd } from "./types.ts";

const STATE_EN: Record<string, string> = {
  AC: "Acre", AL: "Alagoas", AP: "Amapa", AM: "Amazonas", BA: "Bahia", CE: "Ceara", DF: "Federal District", ES: "Espirito Santo",
  GO: "Goias", MA: "Maranhao", MT: "Mato Grosso", MS: "Mato Grosso do Sul", MG: "Minas Gerais", PA: "Para", PB: "Paraiba",
  PR: "Parana", PE: "Pernambuco", PI: "Piaui", RJ: "Rio de Janeiro", RN: "Rio Grande do Norte", RS: "Rio Grande do Sul",
  RO: "Rondonia", RR: "Roraima", SC: "Santa Catarina", SP: "Sao Paulo", SE: "Sergipe", TO: "Tocantins",
};
/** Nome canônico (padrão Google Ads geotargets) — ex.: "Curitiba,State of Parana,Brazil" */
export const canonicalName = (city: string, uf: string) =>
  `${stripAccents(city).replace(/\b\w/g, (c) => c.toUpperCase())},${uf === "DF" ? "Federal District" : "State of " + STATE_EN[uf]},Brazil`;

async function http(url: string, init: RequestInit = {}, timeoutMs = 60000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (r.status === 401 || r.status === 403) throw new ProviderError(`Credenciais recusadas pelo fornecedor (HTTP ${r.status})`, false, r.status);
    if (r.status === 429) throw new ProviderError("Limite de requisições do fornecedor atingido (HTTP 429)", true, 429);
    if (!r.ok) throw new ProviderError(`Fornecedor respondeu HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`, r.status >= 500, r.status);
    return r;
  } catch (e: any) {
    if (e instanceof ProviderError) throw e;
    throw new ProviderError(`Falha de rede com o fornecedor: ${e.message}`, true);
  } finally { clearTimeout(t); }
}

function blockOf(adRank: number, firstOrganicRank: number | null): "top" | "bottom" {
  return firstOrganicRank === null || adRank < firstOrganicRank ? "top" : "bottom";
}

// ------------------------------------------------------------------ DataForSEO
const locCacheFile = path.join(DATA_DIR, "geo", "dataforseo_locations_br.json");
let dfsLocations: any[] | null = null;

export const dataforseo: SerpProvider = {
  id: "dataforseo",
  label: "DataForSEO SERP API",
  configured: () => !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD),
  capabilities: {
    cityLevel: true, mobile: true, originalScreenshot: true, rawHtml: true, adRects: true,
    notes: "Localização por location_code (cidades do Google Ads geotargets) ou coordenadas GPS. Screenshot original via endpoint /v3/serp/screenshot (cobrado à parte). calculate_rectangles fornece coordenadas dos anúncios.",
  },
  async search(q: SerpQuery): Promise<SerpResult> {
    const auth = "Basic " + Buffer.from(`${process.env.DATAFORSEO_LOGIN}:${process.env.DATAFORSEO_PASSWORD}`).toString("base64");
    const headers = { Authorization: auth, "Content-Type": "application/json" };
    const code = await dfsLocationCode(q, headers);
    const task: any = {
      keyword: q.term, language_code: "pt", device: q.device, os: q.device === "mobile" ? "android" : "windows",
      depth: 10, calculate_rectangles: true, se_domain: "google.com.br",
    };
    if (code) task.location_code = code; else task.location_coordinate = `${q.location.lat},${q.location.lon},5000`;
    const r = await http("https://api.dataforseo.com/v3/serp/google/organic/live/advanced", { method: "POST", headers, body: JSON.stringify([task]) });
    const json: any = await r.json();
    const t = json?.tasks?.[0];
    if (!t || t.status_code >= 40000) throw new ProviderError(`DataForSEO: ${t?.status_message || json?.status_message || "resposta inválida"}`, (t?.status_code || 0) >= 50000);
    const res = t.result?.[0] || {};
    const items: any[] = res.items || [];
    const firstOrg = items.find((i) => i.type === "organic")?.rank_absolute ?? null;
    const ads: ObservedAd[] = items.filter((i) => i.type === "paid").map((i, idx) => ({
      position: idx + 1,
      block: blockOf(i.rank_absolute, firstOrg),
      title: i.title || "", description: i.description || (i.description_rows || []).join(" "),
      displayUrl: i.breadcrumb || i.url || "", domain: normalizeDomain(i.domain || i.url), targetUrl: i.url || null,
      advertiserName: null, extensions: [...(i.links || []), ...(i.extra ? [i.extra] : [])],
      rect: i.rectangle ? { x: i.rectangle.x, y: i.rectangle.y, width: i.rectangle.width, height: i.rectangle.height } : null,
    }));
    const organicDomains = items.filter((i) => i.type === "organic").map((i) => ({ position: i.rank_group, domain: normalizeDomain(i.domain) || "" }));
    const cfg = getSetting("providers").dataforseo;
    let cost = Number(json.cost || t.cost || cfg.costPer1k / 1000);
    let screenshot: SerpResult["screenshot"] = null;
    if (q.wantScreenshot && ads.length) {
      try {
        const s = await http("https://api.dataforseo.com/v3/serp/screenshot", { method: "POST", headers, body: JSON.stringify([{ task_id: t.id, browser_screen_scale_factor: 1 }]) });
        const sj: any = await s.json();
        const img = sj?.tasks?.[0]?.result?.[0]?.items?.[0]?.image;
        cost += Number(sj?.cost || 0);
        if (img) {
          const imgRes = await http(img, {}, 60000);
          screenshot = { data: Buffer.from(await imgRes.arrayBuffer()), mime: "image/png", original: true };
        }
      } catch (e: any) {
        screenshot = null; // captura será marcada como incompleta e reprocessada
      }
    }
    return {
      provider: "dataforseo", requestId: t.id, observedLocation: res.location_code ? `location_code ${res.location_code}${res.check_url ? " · " + res.check_url : ""}` : null,
      ads, organicDomains, rawJson: json, rawHtml: null, screenshot, cost,
    };
  },
};

async function dfsLocationCode(q: SerpQuery, headers: any): Promise<number | null> {
  if (!dfsLocations) {
    if (fs.existsSync(locCacheFile)) dfsLocations = JSON.parse(fs.readFileSync(locCacheFile, "utf8"));
    else {
      try {
        const r = await http("https://api.dataforseo.com/v3/serp/google/locations/br", { headers });
        const j: any = await r.json();
        dfsLocations = j?.tasks?.[0]?.result || [];
        fs.writeFileSync(locCacheFile, JSON.stringify(dfsLocations));
      } catch { dfsLocations = []; }
    }
  }
  const want = stripAccents(canonicalName(q.location.name, q.location.uf));
  const hit = dfsLocations!.find((l) => stripAccents(l.location_name || "") === want);
  return hit?.location_code ?? null;
}

// ------------------------------------------------------------------ SerpApi
const serpLocCache = new Map<string, string | null>();
export const serpapi: SerpProvider = {
  id: "serpapi",
  label: "SerpApi (Google Search)",
  configured: () => !!process.env.SERPAPI_KEY,
  capabilities: {
    cityLevel: true, mobile: true, originalScreenshot: false, rawHtml: true, adRects: false,
    notes: "Localização por nome canônico (Locations API). Retorna o HTML original da SERP, mas não fornece screenshot: a imagem gerada a partir do HTML é rotulada como 'renderização do HTML original', nunca como captura original.",
  },
  async search(q: SerpQuery): Promise<SerpResult> {
    const key = process.env.SERPAPI_KEY!;
    const canon = canonicalName(q.location.name, q.location.uf);
    let loc = serpLocCache.get(canon);
    if (loc === undefined) {
      try {
        const r = await http(`https://serpapi.com/locations.json?q=${encodeURIComponent(q.location.name)}&limit=10`);
        const list: any[] = await r.json();
        const hit = list.find((l) => l.country_code === "BR" && stripAccents(l.canonical_name) === stripAccents(canon)) || list.find((l) => l.country_code === "BR");
        loc = hit?.canonical_name || null;
      } catch { loc = null; }
      serpLocCache.set(canon, loc);
    }
    const params = new URLSearchParams({
      engine: "google", q: q.term, google_domain: "google.com.br", gl: "br", hl: "pt-br", device: q.device, api_key: key, no_cache: "true",
    });
    if (loc) params.set("location", loc);
    const r = await http(`https://serpapi.com/search.json?${params}`);
    const json: any = await r.json();
    if (json.error && !/hasn't returned any results/i.test(json.error)) throw new ProviderError(`SerpApi: ${json.error}`, false);
    const ads: ObservedAd[] = (json.ads || []).map((a: any, idx: number) => ({
      position: idx + 1, block: a.block_position === "bottom" ? "bottom" : a.block_position === "top" ? "top" : "other",
      title: a.title || "", description: a.description || "", displayUrl: a.displayed_link || a.link || "",
      domain: normalizeDomain(a.displayed_link) || normalizeDomain(a.link), targetUrl: a.link || null,
      advertiserName: a.source || null, extensions: [...(a.sitelinks?.inline || a.sitelinks || []), ...(a.extensions || [])], rect: null,
    }));
    let rawHtml: string | null = null;
    if (json.search_metadata?.raw_html_file) {
      try { rawHtml = await (await http(`${json.search_metadata.raw_html_file}?api_key=${key}`)).text(); } catch { rawHtml = null; }
    }
    delete json.search_parameters?.api_key;
    return {
      provider: "serpapi", requestId: json.search_metadata?.id || "", observedLocation: json.search_parameters?.location_used || loc || null,
      ads, organicDomains: (json.organic_results || []).map((o: any) => ({ position: o.position, domain: normalizeDomain(o.link) || "" })),
      rawJson: json, rawHtml, screenshot: null, cost: getSetting("providers").serpapi.costPer1k / 1000,
    };
  },
};

// ------------------------------------------------------------------ Bright Data SERP API
export function uule(canonical: string) {
  const len = Buffer.byteLength(canonical);
  const keyChar = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[len % 64];
  return "w+CAIQICI" + keyChar + Buffer.from(canonical).toString("base64");
}

export const brightdata: SerpProvider = {
  id: "brightdata",
  label: "Bright Data SERP API",
  configured: () => !!(process.env.BRIGHTDATA_API_TOKEN && process.env.BRIGHTDATA_ZONE),
  capabilities: {
    cityLevel: true, mobile: true, originalScreenshot: false, rawHtml: true, adRects: false,
    notes: "Geolocalização por parâmetro uule (nome canônico). Resposta parseada (brd_json=1) inclui anúncios superiores/inferiores. Screenshot depende do produto contratado.",
  },
  async search(q: SerpQuery): Promise<SerpResult> {
    const canon = canonicalName(q.location.name, q.location.uf);
    const gUrl = new URL("https://www.google.com.br/search");
    gUrl.searchParams.set("q", q.term); gUrl.searchParams.set("gl", "br"); gUrl.searchParams.set("hl", "pt-BR");
    gUrl.searchParams.set("uule", uule(canon)); gUrl.searchParams.set("brd_json", "1");
    if (q.device === "mobile") gUrl.searchParams.set("brd_mobile", "1");
    const r = await http("https://api.brightdata.com/request", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.BRIGHTDATA_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ zone: process.env.BRIGHTDATA_ZONE, url: gUrl.toString(), format: "raw" }),
    });
    const text = await r.text();
    let json: any;
    try { json = JSON.parse(text); } catch { throw new ProviderError("Bright Data: resposta não-JSON (verifique brd_json na zona)", true); }
    const top = json.top_ads || json.ads?.filter((a: any) => a.block !== "bottom") || [];
    const bottom = json.bottom_ads || [];
    const mk = (a: any, block: "top" | "bottom", idx: number): ObservedAd => ({
      position: idx + 1, block, title: a.title || "", description: a.description || "", displayUrl: a.display_link || a.displayed_link || a.link || "",
      domain: normalizeDomain(a.display_link || a.link), targetUrl: a.link || null, advertiserName: a.source || null, extensions: a.extensions || [], rect: null,
    });
    const ads = [...top.map((a: any, i: number) => mk(a, "top", i)), ...bottom.map((a: any, i: number) => mk(a, "bottom", top.length + i))];
    return {
      provider: "brightdata", requestId: r.headers.get("x-response-id") || r.headers.get("x-brd-request-id") || "", observedLocation: json.general?.location || canon,
      egressIp: r.headers.get("x-brd-ip") || null, ads,
      organicDomains: (json.organic || []).map((o: any, i: number) => ({ position: o.rank || i + 1, domain: normalizeDomain(o.link) || "" })),
      rawJson: json, rawHtml: json.html || null, screenshot: null, cost: getSetting("providers").brightdata.costPer1k / 1000,
    };
  },
};
