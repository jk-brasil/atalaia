import { all, get, run as exec, insert, update, J } from "./db.ts";
import { freeModeBlock, recordUsage, FREE_TIER_PROVIDERS } from "./quota.ts";
import { nowIso, now, localParts, rootDomain, getSetting, normalizeDomain, freeMode } from "./util.ts";
import { getProvider, isPaidProvider } from "./providers/index.ts";
import { ProviderError, type SerpResult } from "./providers/types.ts";
import { storeEvidence, cropAd, renderHtml } from "./evidence.ts";
import { analyzeAd, adHash, brandTerms, classifyPartner, resolveAdvertiser } from "./classify.ts";
import { raiseAlert } from "./notify.ts";
import { onOccurrence } from "./cases.ts";
import { demoSerp } from "./providers/demo.ts";

export function enqueueRun(o: { monitorId?: number | null; keywordId?: number | null; term: string; brandId?: number | null; ibge: number; device: "desktop" | "mobile"; provider: string; scheduledFor?: string; slot?: string; manual?: boolean; suffix?: string }) {
  const m = get<any>("SELECT * FROM municipalities WHERE ibge=?", [o.ibge]);
  if (!m) throw new Error("Município inválido: " + o.ibge);
  const slot = o.slot || nowIso().slice(0, 13);
  const dedupe = `${o.monitorId ?? "manual"}|${o.keywordId ?? o.term}|${o.ibge}|${o.device}|${slot}${o.suffix || ""}`;
  const r = exec(`INSERT OR IGNORE INTO serp_runs (monitor_id,keyword_id,term,brand_id,ibge,uf,region,device,requested_location,provider,status,dedupe_key,scheduled_for,tz,manual,is_demo)
    VALUES (?,?,?,?,?,?,?,?,?,?,'queued',?,?,?,?,?)`,
    [o.monitorId ?? null, o.keywordId ?? null, o.term, o.brandId ?? null, o.ibge, m.uf, m.region, o.device, `${m.name}/${m.uf} (IBGE ${m.ibge})`, o.provider, dedupe, o.scheduledFor || nowIso(), m.tz, o.manual ? 1 : 0, o.provider === "demo" ? 1 : 0]);
  return r.changes ? r.id : null; // null = consulta duplicada evitada
}

/** opts.result: resultado já observado (coleta assistida/manual) — não consulta fornecedor.
 *  opts.skipEvidence: reprocessamento de anotação — evidências da página já gravadas. */
export async function executeRun(runId: number, opts: { at?: Date; result?: SerpResult; skipEvidence?: boolean } = {}) {
  const r = get<any>("SELECT * FROM serp_runs WHERE id=?", [runId]);
  if (!r || !["queued", "failed"].includes(r.status)) return null;
  const mon = r.monitor_id ? get<any>("SELECT * FROM monitors WHERE id=?", [r.monitor_id]) : null;
  const mun = get<any>("SELECT * FROM municipalities WHERE ibge=?", [r.ibge]);
  const kw = r.keyword_id ? get<any>("SELECT * FROM keywords WHERE id=?", [r.keyword_id]) : null;
  const brand = get<any>("SELECT * FROM brands WHERE id=?", [r.brand_id || kw?.brand_id || 1]);
  const product = kw?.product_id ? get<any>("SELECT * FROM products WHERE id=?", [kw.product_id]) : null;
  const cfg = getSetting("monitoring");
  const startedAt = (opts.at || now()).toISOString();
  update("serp_runs", runId, { status: "running", started_at: startedAt, attempts: (r.attempts || 0) + 1 });
  const provider = getProvider(r.provider);
  try {
    const blocked = opts.result ? null : freeModeBlock(r.provider, "serp");
    if (blocked) throw new ProviderError(blocked, false);
    if (!opts.result && !provider.configured()) throw new ProviderError(`Fornecedor ${provider.label} sem credenciais configuradas`, false);
    const policy = mon?.capture_screenshot || cfg.screenshotPolicy;
    const query = { term: r.term, device: r.device, location: { ibge: mun.ibge, name: mun.name, uf: mun.uf, lat: mun.lat, lon: mun.lon }, wantScreenshot: policy !== "never" };
    const ownDomains: string[] = J<string[]>(brand?.own_domains, []).map((d) => normalizeDomain(d)!).filter(Boolean);
    const res = opts.result ? opts.result : r.provider === "demo"
      ? demoSerp({ ...query, brandName: brand?.name, ownDomain: ownDomains[0], at: opts.at })
      : await provider.search(query);
    if (!opts.result && FREE_TIER_PROVIDERS.has(r.provider)) {
      recordUsage(r.provider, "serp", true, String(runId));
      if (freeMode()) res.cost = 0; // dentro da cota gratuita: sem custo
    }
    const synthetic = !!res.synthetic;
    const at = startedAt;
    const lp = localParts(at, mun.tz);

    if (!opts.skipEvidence) storeEvidence({ runId, kind: "raw_json", data: JSON.stringify(res.rawJson, null, 1), mime: "application/json", status: synthetic ? "sintetica" : "completa", synthetic });
    if (res.rawHtml && !opts.skipEvidence) storeEvidence({ runId, kind: "raw_html", data: res.rawHtml, mime: "text/html", status: "completa" });

    const ownRoots = new Set(ownDomains.map(rootDomain));
    const isOwn = (d: string | null) => !!d && ownRoots.has(rootDomain(d));
    const brandAd = res.ads.find((a) => isOwn(a.domain));
    const brandPos = brandAd?.position ?? null;
    const competitorAds = res.ads.filter((a) => !isOwn(a.domain));

    let pageShot: { id: number } | null = null;
    if (opts.skipEvidence) {
      // evidências da página preservadas da captura original
    } else if (res.screenshot) {
      pageShot = storeEvidence({ runId, kind: "screenshot_page", data: res.screenshot.data, mime: res.screenshot.mime, status: res.screenshot.original ? "completa" : "sintetica", synthetic, note: res.screenshot.note });
    } else if (res.rawHtml && competitorAds.length) {
      const png = await renderHtml(res.rawHtml, r.device);
      if (png) storeEvidence({ runId, kind: "html_render", data: png, mime: "image/png", status: "aproximada", note: "Renderização local do HTML original retornado pelo fornecedor. Não substitui screenshot original." });
    }
    const captureComplete = !competitorAds.length || (res.screenshot && (res.screenshot.original || synthetic));
    const terms = brandTerms(brand?.id);
    const organicBrand = res.organicDomains.find((o) => isOwn(o.domain))?.position ?? null;

    for (const ad of res.ads) {
      const own = isOwn(ad.domain);
      let advId: number | null = null, created = false;
      if (!own) { const rr = resolveAdvertiser(ad.domain, ad.advertiserName || null, synthetic); advId = rr?.id ?? null; created = !!rr?.created; }
      const adv = advId ? get<any>("SELECT * FROM advertisers WHERE id=?", [advId]) : null;
      // "acima da marca": acima do anúncio da marca; sem anúncio da marca, ocupar bloco superior = acima do resultado orgânico da marca
      const above = own ? false : brandPos ? ad.position < brandPos : ad.block === "top";
      const hash = adHash(ad);
      const cached = get<any>("SELECT semantic FROM ads WHERE ad_hash=? AND semantic IS NOT NULL LIMIT 1", [hash]);
      const sem = cached ? J(cached.semantic) : analyzeAd(ad, terms);
      const cls = own ? { status: "proprio", partnerId: null, reasons: [] } : classifyPartner({ domain: ad.domain, advertiserId: advId, advertiserCategory: adv?.category, term: r.term, productName: product?.name, uf: r.uf, aboveBrand: above, position: ad.position, date: at });
      const adId = insert("ads", {
        run_id: runId, advertiser_id: advId, domain: ad.domain, display_url: ad.displayUrl, target_url: ad.targetUrl, title: ad.title, description: ad.description,
        extensions: JSON.stringify(ad.extensions || []), position: ad.position, block: ad.block, is_own: own ? 1 : 0, explicit_brand_use: sem.explicit ? 1 : 0,
        above_brand: above ? 1 : 0, ad_hash: hash, semantic: JSON.stringify(sem), partner_status: cls.status, partner_id: cls.partnerId, observed_at: at,
        keyword_id: r.keyword_id, term: r.term, brand_id: brand?.id, product_id: product?.id, ibge: r.ibge, uf: r.uf, region: r.region, device: r.device,
        local_hour: lp.hour, local_weekday: lp.weekday, is_demo: synthetic ? 1 : 0,
      });
      if (!own && res.screenshot?.original && ad.rect) {
        const crop = await cropAd(res.screenshot.data, ad.rect, res.screenshot.mime);
        if (crop) storeEvidence({ runId, adId, kind: "screenshot_ad", data: crop, mime: "image/png", status: "aproximada", note: "Recorte aproximado a partir do screenshot original, pelas coordenadas do fornecedor." });
      }
      if (advId) {
        exec("UPDATE advertisers SET last_seen=? WHERE id=? AND (last_seen IS NULL OR last_seen<?)", [at, advId, at]);
        exec("UPDATE advertisers SET first_seen=? WHERE id=? AND (first_seen IS NULL OR first_seen>?)", [at, advId, at]);
        if (created) raiseAlert({ type: "novo_anunciante", severity: "media", title: `Novo anunciante: ${adv.name}`, body: `Domínio ${ad.domain} apareceu para "${r.term}" em ${mun.name}/${mun.uf} (${r.device}).`, refType: "advertiser", refId: advId, dedupe: `novo:${advId}` });
        if (sem.confusion >= 0.85) raiseAlert({ type: "representacao_indevida", severity: "critica", title: `Possível representação indevida: ${adv.name}`, body: `Anúncio "${ad.title}" sugere identidade oficial da marca.`, refType: "advertiser", refId: advId });
        else if (sem.explicit && cls.status !== "autorizado") raiseAlert({ type: "uso_marca", severity: "alta", title: `Uso explícito da marca: ${adv.name}`, body: `"${ad.title}" — termo "${r.term}".`, refType: "advertiser", refId: advId });
        if (!["autorizado", "irrelevante"].includes(cls.status)) onOccurrence(advId, adId);
      }
    }
    update("serp_runs", runId, {
      status: "done", finished_at: nowIso(), provider_request_id: res.requestId, observed_location: res.observedLocation, egress_ip: res.egressIp || null,
      local_hour: lp.hour, local_weekday: lp.weekday, cost: res.cost || 0, ads_count: res.ads.length, competitor_count: competitorAds.length,
      brand_present: brandAd ? 1 : 0, brand_position: brandPos, organic_brand_position: organicBrand, capture_status: captureComplete ? (synthetic ? "sintetica" : "completa") : "incompleta", error: null,
    });
    void pageShot;
    // Captura incompleta: preserva o que existe e agenda nova tentativa (nova observação independente)
    if (!opts.result && !captureComplete && (r.attempts || 0) + 1 < cfg.maxAttempts && !r.dedupe_key.includes("#recaptura")) {
      enqueueRun({ monitorId: r.monitor_id, keywordId: r.keyword_id, term: r.term, brandId: r.brand_id, ibge: r.ibge, device: r.device, provider: r.provider, suffix: `#recaptura${runId}`, scheduledFor: new Date(now().getTime() + cfg.retryBackoffMinutes * 60000).toISOString() });
    }
    return get<any>("SELECT * FROM serp_runs WHERE id=?", [runId]);
  } catch (e: any) {
    const retryable = opts.result ? false : e instanceof ProviderError ? e.retryable : true;
    const attempts = (r.attempts || 0) + 1;
    if (retryable && attempts < cfg.maxAttempts) {
      update("serp_runs", runId, { status: "queued", error: String(e.message), scheduled_for: new Date(now().getTime() + cfg.retryBackoffMinutes * 60000 * attempts).toISOString() });
    } else {
      update("serp_runs", runId, { status: "failed", error: String(e.message), finished_at: nowIso() });
      raiseAlert({ type: "falha_monitoramento", severity: "alta", title: `Falha de coleta (${provider.label})`, body: String(e.message), refType: "provider", refId: r.provider, dedupe: `falha:${r.provider}:${nowIso().slice(0, 13)}` });
    }
    return get<any>("SELECT * FROM serp_runs WHERE id=?", [runId]);
  }
}

export function queueStats() {
  return all<any>("SELECT status, COUNT(*) n FROM serp_runs GROUP BY status");
}
