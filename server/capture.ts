/** Coleta assistida — modo sem integrações pagas.
 * Pessoas fazem a busca no próprio navegador; a extensão Atalaia (ou o envio manual) registra a página observada.
 * Princípios: nenhuma busca automática, nenhum clique em anúncio, nenhum contorno de CAPTCHA;
 * localização tratada como DECLARADA pelo colaborador (o Google decide pela rede/dispositivo dele). */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { all, get, insert, update, run as exec, J } from "./db.ts";
import { nowIso, now, sha256, uid, audit, normalizeDomain, getSetting, round } from "./util.ts";
import { enqueueRun, executeRun } from "./collector.ts";
import { browser, evidencePath } from "./evidence.ts";
import type { ObservedAd, SerpResult } from "./providers/types.ts";

export const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../extension");
export const EXTRACTOR_VERSION = "1.0";
const extractorSource = () => fs.readFileSync(path.join(EXTENSION_DIR, "extract.js"), "utf8");
const localDate = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));
const err = (msg: string, status = 400) => Object.assign(new Error(msg), { status });

// ------------------------------------------------------------------ Tokens pessoais da extensão
export function createToken(user: any, name: string, ibge?: number | null) {
  if (ibge && !get("SELECT 1 FROM municipalities WHERE ibge=?", [ibge])) throw err("Município inválido");
  const token = "atl_" + crypto.randomBytes(24).toString("base64url");
  const id = insert("api_tokens", { user_id: user.id, name: String(name || "Extensão").slice(0, 80), token_hash: sha256(token), prefix: token.slice(0, 10), ibge: ibge || null });
  audit(user, "coleta.token_criar", "api_token", id, { name, ibge });
  return { id, token, notice: "Copie agora: o token não será exibido novamente." };
}
export function listTokens(user: any) {
  const where = user.role === "admin" ? "" : "WHERE t.user_id=@u";
  return all<any>(`SELECT t.id, t.name, t.prefix, t.ibge, t.last_used_at, t.revoked_at, t.created_at, u.name user_name, m.name city, m.uf
    FROM api_tokens t JOIN users u ON u.id=t.user_id LEFT JOIN municipalities m ON m.ibge=t.ibge ${where} ORDER BY t.id DESC`, where ? { u: user.id } : undefined);
}
export function revokeToken(user: any, id: number) {
  const t = get<any>("SELECT * FROM api_tokens WHERE id=?", [id]);
  if (!t || (t.user_id !== user.id && user.role !== "admin")) throw err("Token não encontrado", 404);
  update("api_tokens", id, { revoked_at: nowIso() });
  audit(user, "coleta.token_revogar", "api_token", id);
  return { ok: true };
}
/** Autenticação da extensão: token pessoal (Bearer atl_…) válido apenas para rotas de coleta. */
export function userFromToken(header?: string) {
  const m = (header || "").match(/^Bearer (atl_[A-Za-z0-9_-]+)$/);
  if (!m) return null;
  const t = get<any>("SELECT t.*, u.name, u.email, u.role, u.active FROM api_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.revoked_at IS NULL", [sha256(m[1])]);
  if (!t || !t.active) return null;
  exec("UPDATE api_tokens SET last_used_at=? WHERE id=?", [nowIso(), t.id]);
  return { id: t.user_id, name: t.name, email: t.email, role: t.role, tokenId: t.id, tokenIbge: t.ibge };
}

// ------------------------------------------------------------------ Roteiro do dia
function planKeywords() {
  const mons = all<any>("SELECT keyword_ids FROM monitors WHERE provider='assistida' AND status='active'");
  const ids = [...new Set(mons.flatMap((m) => J<number[]>(m.keyword_ids, [])))];
  return ids.length
    ? all<any>(`SELECT id, term, weight, intent FROM keywords WHERE status='active' AND id IN (${ids.join(",")}) ORDER BY weight DESC, term`)
    : all<any>("SELECT id, term, weight, intent FROM keywords WHERE status='active' ORDER BY weight DESC, term");
}
export function capturePlan(user: any, ibge?: number) {
  const city = ibge ? get<any>("SELECT ibge, name, uf, tz FROM municipalities WHERE ibge=?", [ibge]) : null;
  const tz = city?.tz || "America/Sao_Paulo";
  const today = localDate(nowIso(), tz);
  const since = new Date(now().getTime() - 36 * 3600000).toISOString();
  const recent = all<any>("SELECT keyword_id, term, ibge, collector_user_id, started_at FROM serp_runs WHERE provider='assistida' AND status='done' AND started_at>=?", [since])
    .filter((r) => localDate(r.started_at, tz) === today);
  const items = planKeywords().map((k) => {
    const mine = recent.filter((r) => (r.keyword_id === k.id || r.term.toLowerCase() === k.term.toLowerCase()) && r.collector_user_id === user.id);
    const inCity = city ? recent.filter((r) => (r.keyword_id === k.id || r.term.toLowerCase() === k.term.toLowerCase()) && r.ibge === city.ibge) : [];
    const last = get<any>("SELECT MAX(started_at) at FROM serp_runs WHERE provider='assistida' AND status='done' AND (keyword_id=? OR term=?)", [k.id, k.term]);
    return { keywordId: k.id, term: k.term, weight: k.weight, capturedTodayByMe: mine.length, capturedTodayInCity: inCity.length, lastCapturedAt: last?.at || null,
      searchUrl: `https://www.google.com.br/search?q=${encodeURIComponent(k.term)}&hl=pt-BR&gl=br` };
  });
  const cfg = getSetting("assisted");
  return {
    city, date: today, goalPerDay: cfg.defaultCapturesPerDay, doneToday: recent.filter((r) => r.collector_user_id === user.id).length,
    teamToday: recent.length, items,
    rules: [
      "Faça a busca normalmente e registre a página. Não clique em anúncios (cliques geram custo para o anunciante).",
      "Se o Google exibir CAPTCHA ou aviso de tráfego incomum, pare e tente mais tarde. A plataforma não contorna esses controles.",
      "Prefira janela anônima ou sem login para reduzir personalização.",
    ],
  };
}

// ------------------------------------------------------------------ Envio de captura
const str = (v: any, max: number) => (v === undefined || v === null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, max);
function sanitizeAds(list: any[]): ObservedAd[] {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((a, i) => {
    const r = a?.rect;
    const rect = r && [r.x, r.y, r.width, r.height].every((n: any) => Number.isFinite(Number(n)) && Number(n) >= 0) && Number(r.width) > 0 && Number(r.height) > 0
      ? { x: Number(r.x), y: Number(r.y), width: Number(r.width), height: Number(r.height) } : null;
    return {
      position: Number(a?.position) > 0 ? Math.round(Number(a.position)) : i + 1,
      block: ["top", "bottom", "other"].includes(a?.block) ? a.block : "top",
      title: str(a?.title, 300), description: str(a?.description, 1000), displayUrl: str(a?.displayUrl, 300),
      domain: normalizeDomain(a?.domain || a?.displayUrl || null), targetUrl: str(a?.targetUrl, 1000) || null,
      advertiserName: str(a?.advertiserName, 120) || null, rect,
    };
  }).filter((a) => a.domain || a.title);
}
function decodeImage(shot: any) {
  if (!shot?.base64) return null;
  const m = String(shot.base64).match(/^data:(image\/(png|jpeg|webp));base64,(.*)$/);
  const mime = m ? m[1] : shot.mime || "image/png";
  if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw err("Formato de imagem não suportado (use PNG, JPEG ou WEBP)");
  const data = Buffer.from(m ? m[3] : String(shot.base64), "base64");
  if (data.length < 100) throw err("Imagem vazia ou inválida");
  if (data.length > 12 * 1024 * 1024) throw err("Imagem acima de 12 MB");
  const hash = sha256(data);
  if (shot.sha256 && String(shot.sha256).toLowerCase() !== hash) throw err("SHA-256 da imagem não confere com o calculado no navegador: envio descartado (possível corrupção).", 422);
  return { data, mime, sha256: hash };
}

export async function submitCapture(user: any, b: any, meta: { userAgent?: string } = {}) {
  if (b?.captcha) throw err("A página exibia CAPTCHA/aviso de tráfego incomum. A plataforma não contorna esses controles: tente mais tarde.", 422);
  const term = str(b?.term, 200);
  if (!term) throw err("Informe o termo pesquisado");
  const ibge = Number(b?.ibge || user.tokenIbge);
  const mun = get<any>("SELECT * FROM municipalities WHERE ibge=?", [ibge]);
  if (!mun) throw err("Informe o município onde a busca foi feita (código IBGE)");
  const device = b?.device === "mobile" ? "mobile" : "desktop";
  const source = b?.source === "extensao" ? "extensao" : "upload";
  const shot = decodeImage(b?.screenshot);
  if (!shot) throw err("A captura de tela é obrigatória");
  const html = b?.html ? String(b.html) : null;
  if (html && html.length > 8 * 1024 * 1024) throw err("HTML acima de 8 MB");
  const ads = sanitizeAds(b?.ads);
  const organic = (Array.isArray(b?.organic) ? b.organic : []).slice(0, 30)
    .map((o: any, i: number) => ({ position: Number(o?.position) || i + 1, domain: normalizeDomain(o?.domain) })).filter((o: any) => o.domain);
  let at = now();
  if (source === "upload" && b?.observedAt) {
    const d = new Date(b.observedAt);
    if (isNaN(d.getTime()) || d.getTime() > now().getTime() + 5 * 60000 || d.getTime() < now().getTime() - 30 * 86400000) throw err("Data/hora da observação inválida (até 30 dias atrás)");
    at = d;
  }
  const kw = b?.keywordId ? get<any>("SELECT * FROM keywords WHERE id=?", [b.keywordId]) : get<any>("SELECT * FROM keywords WHERE lower(term)=lower(?) ORDER BY id LIMIT 1", [term]);
  const reqId = uid("CA-");
  const runId = enqueueRun({ keywordId: kw?.id ?? null, term, brandId: kw?.brand_id ?? null, ibge, device, provider: "assistida", manual: true, suffix: `#${reqId}`, scheduledFor: at.toISOString() });
  if (!runId) throw err("Captura duplicada");
  exec("UPDATE serp_runs SET collector_user_id=?, source=? WHERE id=?", [user.id, source, runId]);
  const googleLocation = str(b?.googleLocation, 200) || null;
  const rawJson = {
    tipo: "coleta_assistida", origem: source === "extensao" ? "Extensão Atalaia (captura da aba visível do navegador do colaborador)" : "Envio manual (imagem enviada pelo usuário; origem declarada)",
    colaborador: { id: user.id, nome: user.name }, localizacaoDeclarada: `${mun.name}/${mun.uf} (IBGE ${mun.ibge})`, localizacaoInformadaPeloGoogle: googleLocation,
    pageUrl: str(b?.pageUrl, 2000) || null, dispositivo: device, janelaAnonima: b?.incognito ?? null, userAgent: str(b?.userAgent || meta.userAgent, 400) || null,
    viewport: b?.viewport || null, observadoEm: at.toISOString(), recebidoEm: nowIso(), relogioDoNavegador: str(b?.clientCapturedAt, 40) || null,
    screenshotSha256: shot.sha256, rotuloPatrocinadoNaPagina: !!b?.sponsoredLabel, extrator: b?.extractorVersion || null,
    anunciosReconhecidos: ads.length, organicos: organic, observacao: "Localização declarada pelo colaborador. O Google define a localização pela rede/dispositivo; o texto do rodapé (quando presente) é o indício observado.",
  };
  const result: SerpResult = {
    provider: "assistida", requestId: reqId, observedLocation: googleLocation ? `Rodapé do Google: ${googleLocation}` : null, egressIp: null,
    ads, organicDomains: organic, rawJson, rawHtml: html, cost: 0,
    screenshot: { data: shot.data, mime: shot.mime, original: true, note: source === "extensao" ? `Captura original da aba do navegador de ${user.name} (extensão Atalaia). SHA-256 calculado no navegador e conferido no servidor.` : `Imagem enviada por ${user.name} (origem declarada: captura feita pelo próprio usuário).` },
  };
  const out = await executeRun(runId, { at, result });
  const review = !ads.length && b?.sponsoredLabel ? "anotar" : ads.length ? "ok" : "sem_anuncios";
  update("serp_runs", runId, { review_status: review, ...(review === "anotar" ? { capture_status: "incompleta" } : {}) });
  audit(user, "coleta.enviar", "serp_run", runId, { source, term, ibge, ads: ads.length, sha256: shot.sha256 });
  return { runId, status: out?.status, ads: ads.length, competitorAds: out?.competitor_count ?? 0, review,
    message: review === "anotar" ? "Página com rótulo 'Patrocinado', mas nenhum anúncio reconhecido automaticamente: anote os anúncios no portal (Coleta assistida → Capturas)." : out?.status === "done" ? "Captura registrada." : out?.error };
}

/** Anotação manual dos anúncios de uma captura já registrada (evidências da página são preservadas). */
export async function annotateRun(user: any, runId: number, adsIn: any[]) {
  const r = get<any>("SELECT * FROM serp_runs WHERE id=?", [runId]);
  if (!r || r.provider !== "assistida") throw err("Captura assistida não encontrada", 404);
  const ads = sanitizeAds(adsIn);
  if (!ads.length) throw err("Informe ao menos um anúncio (domínio ou título)");
  const shotEv = get<any>("SELECT * FROM evidence WHERE run_id=? AND kind='screenshot_page' ORDER BY id LIMIT 1", [runId]);
  const rawEv = get<any>("SELECT * FROM evidence WHERE run_id=? AND kind='raw_json' ORDER BY id LIMIT 1", [runId]);
  const raw = rawEv ? J<any>(fs.readFileSync(evidencePath(rawEv), "utf8"), {}) : {};
  const prevAds = all<any>("SELECT id FROM ads WHERE run_id=?", [runId]);
  if (prevAds.length) {
    if (get("SELECT 1 FROM evidence WHERE ad_id IN (" + prevAds.map((a) => a.id).join(",") + ") AND legal_hold=1")) throw err("Há evidências em retenção legal ligadas aos anúncios desta captura.");
    exec(`UPDATE evidence SET ad_id=NULL WHERE ad_id IN (${prevAds.map((a) => a.id).join(",")})`);
    exec("DELETE FROM ads WHERE run_id=?", [runId]);
  }
  update("serp_runs", runId, { status: "queued" });
  // anotação guardada como evidência própria (quem anotou, quando, o quê)
  const { storeEvidence } = await import("./evidence.ts");
  storeEvidence({ runId, kind: "raw_json", data: JSON.stringify({ tipo: "anotacao_manual", anotadoPor: { id: user.id, nome: user.name }, anotadoEm: nowIso(), anuncios: ads, observacao: "Transcrição humana da captura original; conferir com a imagem." }, null, 1), mime: "application/json", status: "completa" });
  const result: SerpResult = {
    provider: "assistida", requestId: r.provider_request_id || uid("CA-"), observedLocation: r.observed_location, ads, organicDomains: raw?.organicos || [], rawJson: raw, cost: 0,
    screenshot: shotEv ? { data: fs.readFileSync(evidencePath(shotEv)), mime: shotEv.mime, original: true } : null,
  };
  const out = await executeRun(runId, { at: new Date(r.started_at || r.scheduled_for), result, skipEvidence: true });
  update("serp_runs", runId, { review_status: "anotado" });
  audit(user, "coleta.anotar", "serp_run", runId, { ads: ads.length });
  return { runId, status: out?.status, ads: ads.length };
}

/** Extração a partir de HTML salvo ("Salvar página como…"), em navegador local sem JavaScript da página. */
export async function extractFromHtml(html: string) {
  if (!html || html.length > 8 * 1024 * 1024) throw err("HTML ausente ou acima de 8 MB");
  let b: any;
  try { b = await browser(); } catch { throw err("Extração automática indisponível neste servidor (Chromium não instalado). Anote os anúncios manualmente."); }
  const page = await b.newPage({ viewport: { width: 1366, height: 900 }, javaScriptEnabled: false });
  try {
    await page.route("**/*", (route: any) => (route.request().resourceType() === "document" ? route.continue() : route.abort()));
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 15000 });
    const src = extractorSource();
    const res = await page.evaluate(`(function(){ ${src}; return atalaiaExtract(document, null); })()`);
    return { ...(res as any), extractorVersion: EXTRACTOR_VERSION, note: "Extração automática do HTML salvo — confira com a imagem antes de enviar." };
  } finally { await page.close(); }
}

// ------------------------------------------------------------------ Painel
export function captureOverview(days = 30) {
  const since = new Date(now().getTime() - days * 86400000).toISOString();
  const runs = all<any>(`SELECT r.id, r.term, r.ibge, r.uf, r.device, r.source, r.review_status, r.capture_status, r.ads_count, r.competitor_count, r.finished_at,
      r.observed_location, r.requested_location, r.status, r.error, r.started_at observed_at, r.is_demo, u.name collector FROM serp_runs r LEFT JOIN users u ON u.id=r.collector_user_id
      WHERE r.provider='assistida' AND (r.started_at>=? OR r.status!='done') ORDER BY r.started_at DESC LIMIT 300`, [since]);
  const done = runs.filter((r) => r.status === "done");
  const byCollector = new Map<string, number>();
  for (const r of done) byCollector.set(r.collector || "—", (byCollector.get(r.collector || "—") || 0) + 1);
  const cities = new Set(done.map((r) => r.ibge));
  const ufs = new Set(done.map((r) => r.uf));
  return {
    days, total: done.length, withCompetitor: done.filter((r) => r.competitor_count > 0).length, toAnnotate: runs.filter((r) => r.review_status === "anotar").length,
    cities: cities.size, ufs: ufs.size, municipalityCoverage: round(cities.size / 5571, 4),
    collectors: [...byCollector.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
    runs,
  };
}

/** Capacidade da coleta assistida (custo de fornecedor zero; custo é tempo das pessoas). */
export function assistedCapacity(o: { collaborators: number; capturesPerDay: number; workdaysPerMonth?: number; secondsPerCapture?: number; keywords?: number; devices?: number }) {
  const cfg = getSetting("assisted");
  const workdays = o.workdaysPerMonth ?? cfg.workdaysPerMonth;
  const secs = o.secondsPerCapture ?? cfg.secondsPerCapture;
  const perDay = Math.max(0, o.collaborators) * Math.max(0, o.capturesPerDay);
  const perMonth = perDay * workdays;
  const hoursPerMonth = (perMonth * secs) / 3600;
  const fullNational = 5571 * (o.keywords || 10) * (o.devices || 2) * 24 * 30;
  return {
    capturesPerDay: perDay, capturesPerMonth: perMonth, peopleHoursPerMonth: round(hoursPerMonth, 1), minutesPerPersonPerDay: round((o.capturesPerDay * secs) / 60, 1),
    maxCities: o.collaborators, providerCostBRL: 0, shareOfNationalScenario: round(perMonth / fullNational, 6),
    notes: [
      "Custo de fornecedor: R$ 0. O custo real é o tempo dos colaboradores.",
      "Cobertura geográfica = cidades onde há colaboradores. Não representa o país inteiro.",
      `Equivale a ${(100 * perMonth / fullNational).toLocaleString("pt-BR", { maximumFractionDigits: 4 })}% do cenário de cobertura nacional integral (5.571 municípios × termos × dispositivos × 24/dia).`,
      "Horário concentrado no expediente: anúncios noturnos/fins de semana ficam sub-representados.",
    ],
  };
}
