import express, { type Request, type Response } from "express";
import fs from "node:fs";
import { all, get, insert, update, run, J, tx } from "./db.ts";
import { nowIso, audit, freeMode, allSettings, setSetting, getSetting, verifyAuditChain, toCsv, parseCsv, normalizeDomain, DEFAULT_SETTINGS, daysAgo } from "./util.ts";
import { login, logout, requireAuth, requireRole, createUser, ROLE_LABEL, hashPassword } from "./auth.ts";
import * as A from "./analytics.ts";
import { financialModel, allocate, interventions } from "./finance.ts";
import { computeScores, recommendations, CRITERIA } from "./score.ts";
import { sizing, scenarioPresets, monitorSizing } from "./sizing.ts";
import { enqueueRun, executeRun, queueStats } from "./collector.ts";
import { providerStatus } from "./providers/index.ts";
import { evidencePath, verifyEvidence, verifyAllEvidence, KIND_LABEL } from "./evidence.ts";
import { CATEGORY_LABEL, PARTNER_STATUS, reclassifyAds } from "./classify.ts";
import { approveAndSend, editCommunication, decide, revalidate, setCaseStatus, createCommunication, caseEvent, COMM_KIND, CASE_STATUS, legalBlocks, lastOccurrence } from "./cases.ts";
import { ask } from "./assistant.ts";
import { aiStatus } from "./ai.ts";
import { suggestKeywords, enrichAdvertiser, detectRelationships } from "./intel.ts";
import { buildReport, REPORT_KINDS } from "./reports.ts";
import { schedulerState, budgetCheck, scheduleDueMonitors, processQueue } from "./scheduler.ts";
import { ALERT_TYPES, deliveryMode } from "./notify.ts";
import { resolveScope, municipalityCount } from "./geo.ts";
import { createToken, listTokens, revokeToken, userFromToken, capturePlan, submitCapture, annotateRun, extractFromHtml, captureOverview, assistedCapacity, EXTENSION_DIR } from "./capture.ts";
import { importAuctionInsights, auctionSummary } from "./auction.ts";
import { automationStatus, runJob, JOB_LABEL, type JobId } from "./automation.ts";
import { refreshSerpapiAccount, freeMonitorPlan, FREE_TIER_PROVIDERS, serpapiQuota } from "./quota.ts";
import { transparencyConfigured, transparencyFor, fetchTransparency } from "./transparency.ts";
import { googleAdsConfigured } from "./googleads.ts";
import { findContact, saveSuggestedContact, lookupHistory } from "./contactfinder.ts";
import { mailboxConfigured } from "./mailbox.ts";
import { zipSync, strToU8 } from "fflate";

export const api = express.Router();
const U = (req: Request) => (req as any).user;
const wrap = (fn: (req: Request, res: Response) => any) => async (req: Request, res: Response) => {
  try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); }
  catch (e: any) { if (!res.headersSent) res.status(e.status || 400).json({ error: e.message || String(e) }); }
};
const ids = (v: any) => (Array.isArray(v) ? v : v ? String(v).split(",") : []).map(Number).filter(Boolean);
const MARKETING = requireRole("marketing", "juridico");
const ADMIN = requireRole();

// ---------------------------------------------------------------- Coleta assistida (modo sem custo)
// Rotas acessíveis por sessão do portal OU por token pessoal da extensão (escopo restrito a coleta).
const captureAuth = (req: Request, res: Response, next: any) => {
  const u = U(req) || userFromToken(req.headers.authorization);
  if (!u) return res.status(401).json({ error: "Token da extensão inválido ou revogado." });
  (req as any).captureUser = u; next();
};
const CU = (req: Request) => (req as any).captureUser;
api.get("/capture/ping", captureAuth, wrap((req) => ({ ok: true, user: { name: CU(req).name, role: CU(req).role }, tokenIbge: CU(req).tokenIbge ?? null, serverTime: nowIso(), freeMode: freeMode() })));
api.get("/capture/plan", captureAuth, wrap((req) => capturePlan(CU(req), Number(req.query.ibge || CU(req).tokenIbge) || undefined)));
api.get("/capture/municipalities", captureAuth, wrap((req) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return [];
  return all("SELECT ibge, name, uf FROM municipalities WHERE name LIKE ? OR CAST(ibge AS TEXT)=? ORDER BY capital DESC, priority DESC, name LIMIT 15", [`%${q}%`, q]);
}));
api.post("/capture/submit", captureAuth, wrap((req) => submitCapture(CU(req), req.body, { userAgent: req.headers["user-agent"] })));
api.post("/capture/extract-html", requireAuth, wrap((req) => extractFromHtml(String(req.body.html || ""))));
api.post("/capture/runs/:id/annotate", MARKETING, wrap((req) => annotateRun(U(req), Number(req.params.id), req.body.ads)));
api.get("/capture/overview", requireAuth, wrap((req) => captureOverview(Number(req.query.days || 30))));
api.post("/capture/capacity", requireAuth, wrap((req) => assistedCapacity(req.body)));
api.get("/capture/tokens", requireAuth, wrap((req) => listTokens(U(req))));
api.post("/capture/tokens", requireAuth, wrap((req) => createToken(U(req), req.body.name, Number(req.body.ibge) || null)));
api.delete("/capture/tokens/:id", requireAuth, wrap((req) => revokeToken(U(req), Number(req.params.id))));
api.get("/capture/extension.zip", requireAuth, wrap((req, res) => {
  const files: Record<string, Uint8Array> = {};
  for (const f of fs.readdirSync(EXTENSION_DIR)) if (fs.statSync(`${EXTENSION_DIR}/${f}`).isFile()) files[`atalaia-coletor/${f}`] = new Uint8Array(fs.readFileSync(`${EXTENSION_DIR}/${f}`));
  files["atalaia-coletor/LEIA-ME.txt"] = strToU8("Chrome/Edge: chrome://extensions → ative 'Modo do desenvolvedor' → 'Carregar sem compactação' → selecione esta pasta.\nDepois, nas opções da extensão, informe o endereço do portal, o token pessoal e sua cidade.\n");
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", "attachment; filename=atalaia-coletor.zip");
  res.end(Buffer.from(zipSync(files)));
}));

// ---------------------------------------------------------------- Leilão (Auction Insights exportado do Google Ads)
api.get("/auction-insights", requireAuth, wrap(() => auctionSummary()));
api.post("/auction-insights/import", MARKETING, wrap((req) => importAuctionInsights(U(req), req.body)));
// ---------------------------------------------------------------- Fontes automáticas sem custo
api.get("/automation", requireAuth, wrap(async () => { if (process.env.SERPAPI_KEY) await refreshSerpapiAccount().catch(() => {}); return automationStatus(); }));
api.post("/automation/:job/run", MARKETING, wrap(async (req) => {
  const job = String(req.params.job) as JobId;
  if (!JOB_LABEL[job]) throw new Error("Fonte desconhecida");
  audit(U(req), "automacao.executar", "job", job);
  return runJob(job, U(req));
}));
api.post("/automation/free-monitor", MARKETING, wrap((req) => {
  const p = freeMonitorPlan({ keywords: Number(req.body.keywords) || 4, devices: req.body.devices });
  if (!p.frequencyMinutes || !p.keywords.length) throw new Error("A cota gratuita configurada não comporta um monitor com essas palavras.");
  const fields = monitorFields({ name: "Monitor automático gratuito (SerpApi)", keyword_ids: p.keywords.map((k: any) => k.id), devices: p.devices, geo: p.geo,
    frequency_minutes: p.frequencyMinutes, provider: "serpapi", priority: 2, capture_screenshot: "never" });
  const active = !!process.env.SERPAPI_KEY;
  const id = insert("monitors", { ...fields, status: active ? "active" : "draft", next_run_at: active ? nowIso() : null });
  audit(U(req), "monitor.criar_gratuito", "monitor", id, { plan: { perRun: p.perRun, runsPerMonth: p.runsPerMonth, frequencyMinutes: p.frequencyMinutes } });
  return { id, active, plan: p };
}));
api.get("/advertisers/:id/transparency", requireAuth, wrap((req) => ({ configured: transparencyConfigured(), creatives: transparencyFor(Number(req.params.id)) })));
api.post("/advertisers/:id/transparency", MARKETING, wrap(async (req) => { audit(U(req), "transparencia.consultar", "advertiser", req.params.id); return fetchTransparency(Number(req.params.id)); }));

// ---------------------------------------------------------------- Modo sem integrações pagas
api.get("/free-stack", requireAuth, wrap(() => {
  const s = getSetting("delivery");
  return {
    freeMode: freeMode(),
    items: [
      { key: "coleta", label: "Coleta de SERP (automática)", free: `SerpApi plano gratuito com trava rígida na cota (${serpapiQuota().monthly}/mês; nunca gera cobrança) + coleta assistida opcional`, status: process.env.SERPAPI_KEY ? "configurado" : "pendente", paidAlternative: "DataForSEO / SerpApi pago / Bright Data" },
      { key: "oficial", label: "Concorrentes nos leilões (oficial)", free: "Relatório 'Informações do leilão' agendado no Google Ads, lido automaticamente da caixa de e-mail (IMAP); importação manual também disponível", status: mailboxConfigured() ? "configurado" : get("SELECT 1 FROM auction_imports LIMIT 1") ? "em_uso" : "pendente", paidAlternative: "—" },
      { key: "financeiro", label: "Dados de mídia própria (automático)", free: "API do Google Ads (gratuita): IS, IS perdida, CPC, custos por dia/hora/cidade, sincronizados a cada 6 h", status: googleAdsConfigured() ? "configurado" : get("SELECT 1 FROM media_metrics WHERE source NOT IN ('demo') LIMIT 1") ? "em_uso" : "pendente", paidAlternative: "—" },
      { key: "transparencia", label: "Centro de Transparência de Anúncios", free: "Consulta semanal automática dos concorrentes de maior risco (reserva da cota gratuita do SerpApi) + link manual no perfil", status: process.env.SERPAPI_KEY ? "configurado" : "disponivel", paidAlternative: "—" },
      { key: "email", label: "E-mail", free: "SMTP do e-mail corporativo já contratado (Microsoft 365/Google Workspace)", status: process.env.SMTP_URL ? "configurado" : "pendente", paidAlternative: "—" },
      { key: "tsa", label: "Carimbo de tempo", free: "FreeTSA (RFC 3161, gratuito, sem validade ICP-Brasil) + SHA-256 e cadeia de hash locais", status: process.env.TSA_URL ? "configurado" : "pendente", paidAlternative: "ACT ICP-Brasil" },
      { key: "ia", label: "IA", free: "Motores determinísticos locais (assistente, análise semântica, sugestões)", status: "disponivel", paidAlternative: "Claude (API Anthropic)" },
      { key: "alertas", label: "Alertas", free: "In-app, e-mail corporativo, Microsoft Teams (webhook), webhook genérico", status: process.env.TEAMS_WEBHOOK_URL || process.env.ALERT_WEBHOOK_URL ? "configurado" : "disponivel", paidAlternative: "WhatsApp Business (cobrado por mensagem)" },
    ],
    authorizedRecipientDomains: s?.authorizedRecipientDomains || [],
  };
}));

// ---------------------------------------------------------------- Sessão
api.post("/auth/login", wrap((req, res) => {
  const r = login(req.body.email, req.body.password);
  if (!r) { res.status(401).json({ error: "E-mail ou senha inválidos" }); return; }
  res.setHeader("Set-Cookie", `atl_session=${r.token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  audit(r.user, "sessao.login", "user", r.user.id);
  return { user: r.user };
}));
api.post("/auth/logout", wrap((req, res) => { logout(req); res.setHeader("Set-Cookie", "atl_session=; Path=/; Max-Age=0"); return { ok: true }; }));
api.use(requireAuth);
api.get("/me", wrap((req) => ({ user: U(req), roles: ROLE_LABEL })));

// ---------------------------------------------------------------- Metadados e pesquisa global
api.get("/meta", wrap(() => ({
  brands: all("SELECT * FROM brands"), products: all("SELECT * FROM products"), groups: all("SELECT * FROM keyword_groups"),
  keywords: all("SELECT id, term, brand_id, product_id, group_id, intent, weight, status FROM keywords WHERE status IN ('active','paused')"),
  states: all("SELECT * FROM states ORDER BY uf"), regions: ["Norte", "Nordeste", "Centro-Oeste", "Sudeste", "Sul"],
  categories: CATEGORY_LABEL, partnerStatus: PARTNER_STATUS, commKinds: COMM_KIND, caseStatus: CASE_STATUS, alertTypes: ALERT_TYPES,
  reportKinds: REPORT_KINDS, criteria: CRITERIA, evidenceKinds: KIND_LABEL, kpiDefs: A.KPI_DEFS, branding: getSetting("branding"),
  municipalityCount: municipalityCount(), providers: providerStatus(), plan: getSetting("plan"), ai: aiStatus(), deliveryMode: deliveryMode(),
  demoData: !!get("SELECT 1 FROM serp_runs WHERE is_demo=1 LIMIT 1"), realData: !!get("SELECT 1 FROM serp_runs WHERE is_demo=0 AND status='done' LIMIT 1"),
  counts: { pendingApprovals: get<any>("SELECT COUNT(*) n FROM communications WHERE status IN ('pendente','revisao_juridica','revalidacao')").n, unreadAlerts: get<any>("SELECT COUNT(*) n FROM alerts WHERE read_at IS NULL").n },
})));
api.get("/search", wrap((req) => {
  const q = `%${String(req.query.q || "").trim()}%`;
  if (q.length < 4) return [];
  return [
    ...all<any>("SELECT id, name label, primary_domain sub, 'anunciante' type FROM advertisers WHERE name LIKE ? OR primary_domain LIKE ? OR cnpj LIKE ? LIMIT 6", [q, q, q]),
    ...all<any>("SELECT id, term label, status sub, 'palavra' type FROM keywords WHERE term LIKE ? LIMIT 5", [q]),
    ...all<any>("SELECT id, uid label, kind sub, 'evidencia' type FROM evidence WHERE uid LIKE ? OR sha256 LIKE ? LIMIT 5", [q, q]),
    ...all<any>("SELECT c.id, 'Caso #' || c.id label, adv.name sub, 'caso' type FROM cases c JOIN advertisers adv ON adv.id=c.advertiser_id WHERE adv.name LIKE ? OR CAST(c.id AS TEXT) LIKE ? LIMIT 5", [q, q]),
    ...all<any>("SELECT ibge id, name || '/' || uf label, 'município' sub, 'municipio' type FROM municipalities WHERE name LIKE ? LIMIT 4", [q]),
  ];
}));

// ---------------------------------------------------------------- Dashboard & análises
api.get("/dashboard", wrap((req) => {
  const f = A.parseFilters(req.query);
  const fin = financialModel(f);
  const iv = interventions(f);
  const cov = coverage(f);
  return {
    filters: f, kpis: A.kpis(f), finance: { method: fin.method, confidence: fin.confidence, scenarios: fin.scenarios, official: fin.official },
    interventions: { savings: iv.savings, roi: iv.roi, platformCost: iv.platformCost }, coverage: cov,
    series: A.timeseries(f), advertisers: A.rankAdvertisers(f, 10), keywords: A.rankKeywords(f, 8), geo: A.geo(f, "uf"),
    matrix: A.hourWeekMatrix(f), products: A.byDimension(f, "product"), devices: A.byDimension(f, "device"),
    criticality: all("SELECT score_level k, COUNT(*) n FROM advertisers WHERE score IS NOT NULL GROUP BY score_level"),
    financialRanking: allocate(f, "advertiser").slice(0, 8), cpcSeries: fin.series,
    alerts: all("SELECT * FROM alerts ORDER BY created_at DESC LIMIT 8"), insights: A.insights(f, 7).items.slice(0, 5),
    interventionsDetail: iv.items.slice(0, 6), defs: A.KPI_DEFS,
  };
}));
function coverage(f: A.Filters) {
  const universe = new Set<number>();
  for (const m of all<any>("SELECT geo FROM monitors WHERE status='active'")) for (const x of resolveScope(J(m.geo, { mode: "capitals" }))) universe.add(x.ibge);
  const R = A.runsWhere(f);
  const s = get<any>(`SELECT COUNT(DISTINCT ibge) muns, COUNT(DISTINCT uf) ufs, COUNT(*) runs FROM serp_runs r WHERE ${R.sql}`, R.params);
  const st = get<any>("SELECT SUM(status='done') done, SUM(status='failed') failed, SUM(capture_status='incompleta') incomplete, COUNT(*) total FROM serp_runs WHERE scheduled_for>=?", [f.from]);
  return { universe: universe.size, municipalitiesSampled: s.muns, ufsSampled: s.ufs, runs: s.runs, totalMunicipalities: municipalityCount(), effectiveCoverage: universe.size ? Math.min(1, s.muns / universe.size) : 0, successRate: st.total ? st.done / st.total : null, failed: st.failed || 0, incompleteCaptures: st.incomplete || 0 };
}
api.get("/analytics/explore", wrap((req) => A.explore(A.parseFilters(req.query), { limit: Number(req.query.limit || 50), offset: Number(req.query.offset || 0), sort: req.query.sort as string, dir: req.query.dir as string, q: req.query.q as string, onlyOccurrences: req.query.all !== "1" })));
api.get("/analytics/explore.csv", wrap((req, res) => {
  const r = A.explore(A.parseFilters(req.query), { limit: 5000, q: req.query.q as string });
  res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", "attachment; filename=observacoes.csv");
  res.send(toCsv(r.rows.map((x) => ({ ...x, partner_status: PARTNER_STATUS[x.partner_status]?.label || x.partner_status }))));
}));
api.get("/analytics/summary", wrap((req) => {
  const f = A.parseFilters(req.query);
  return { kpis: A.kpis(f), advertisers: A.rankAdvertisers(f, 50), keywords: A.rankKeywords(f, 50), geo: A.geo(f, (req.query.level as any) || "uf"), matrix: A.hourWeekMatrix(f), series: A.timeseries(f), devices: A.byDimension(f, "device"), categories: A.byDimension(f, "category"), partnerStatus: A.byDimension(f, "partner_status") };
}));
api.get("/analytics/library", wrap((req) => A.adLibrary(A.parseFilters(req.query), req.query.q as string)));
api.get("/analytics/insights", wrap((req) => A.insights(A.parseFilters(req.query), Number(req.query.days || 7))));
api.get("/analytics/geo", wrap((req) => A.geo(A.parseFilters(req.query), (req.query.level as any) || "uf")));

// ---------------------------------------------------------------- Financeiro
api.get("/finance", wrap((req) => {
  const f = A.parseFilters(req.query);
  const dims = ["advertiser", "term", "uf", "device", "local_hour", "product", "region"] as const;
  return { model: financialModel(f), interventions: interventions(f), allocations: Object.fromEntries(dims.map((d) => [d, allocate(f, d).slice(0, 30)])), media: all("SELECT source, MIN(date) first, MAX(date) last, COUNT(*) rows, SUM(cost) cost FROM media_metrics GROUP BY source") };
}));
api.post("/finance/import", MARKETING, wrap((req) => {
  const rows = parseCsv(String(req.body.csv || ""));
  const source = String(req.body.source || "csv");
  const num = (v: any) => (v === undefined || v === "" ? null : Number(String(v).replace(/\./g, "").replace(",", ".").replace(/[^\d.-]/g, "")));
  const pct = (v: any) => { const n = num(v); return n === null ? null : n > 1 ? n / 100 : n; };
  let n = 0;
  tx(() => {
    for (const r of rows) {
      const date = r.date || r.data || r.dia; if (!date) continue;
      const iso = /^\d{2}\/\d{2}\/\d{4}$/.test(date) ? date.split("/").reverse().join("-") : date.slice(0, 10);
      run(`INSERT INTO media_metrics (source,date,keyword,uf,device,impressions,clicks,cost,conversions,impression_share,top_impression_share,abs_top_impression_share,leads,mqls,sqls,opportunities,revenue,imported_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,date,keyword,uf,device) DO UPDATE SET impressions=excluded.impressions, clicks=excluded.clicks, cost=excluded.cost, conversions=excluded.conversions, impression_share=excluded.impression_share, top_impression_share=excluded.top_impression_share, leads=excluded.leads, mqls=excluded.mqls, sqls=excluded.sqls, opportunities=excluded.opportunities, revenue=excluded.revenue, imported_at=excluded.imported_at`,
        [source, iso, r.keyword || r.palavra_chave || r.termo || "*", r.uf || "*", r.device || r.dispositivo || "*", num(r.impressions ?? r.impressoes), num(r.clicks ?? r.cliques), num(r.cost ?? r.custo ?? r.investimento), num(r.conversions ?? r.conversoes),
         pct(r.impression_share ?? r.parcela_de_impressoes), pct(r.top_impression_share ?? r.parcela_superior), pct(r.abs_top_impression_share), num(r.leads), num(r.mqls), num(r.sqls), num(r.opportunities ?? r.oportunidades), num(r.revenue ?? r.receita), nowIso()]);
      n++;
    }
  });
  audit(U(req), "financeiro.importar", "media_metrics", source, { rows: n });
  return { imported: n, ignored: rows.length - n };
}));

// ---------------------------------------------------------------- Palavras-chave
api.get("/keywords", wrap((req) => {
  const f = A.parseFilters({ ...req.query, includeDemo: "true" });
  const stats = new Map(A.rankKeywords(f, 10000).map((k) => [k.term, k]));
  return all<any>("SELECT k.*, p.name product, g.name grp FROM keywords k LEFT JOIN products p ON p.id=k.product_id LEFT JOIN keyword_groups g ON g.id=k.group_id ORDER BY k.status, k.term").map((k) => ({ ...k, stats: stats.get(k.term) || null }));
}));
api.post("/keywords", MARKETING, wrap((req) => {
  const b = req.body;
  const terms: string[] = (Array.isArray(b.terms) ? b.terms : String(b.term || "").split(/\n/)).map((t: string) => t.trim()).filter(Boolean);
  let created = 0;
  for (const term of terms) { try { insert("keywords", { term, brand_id: b.brand_id || 1, product_id: b.product_id || null, group_id: b.group_id || null, intent: b.intent || "institucional", weight: b.weight || 3, status: "active", origin: "manual" }); created++; } catch {} }
  audit(U(req), "palavra.criar", "keyword", terms.join("|"), { created });
  return { created, duplicates: terms.length - created };
}));
api.put("/keywords/:id", MARKETING, wrap((req) => {
  const { term, product_id, group_id, intent, weight, status } = req.body;
  if (status === "active") { const k = get<any>("SELECT * FROM keywords WHERE id=?", [req.params.id]); if (k?.status === "suggested") audit(U(req), "palavra.aprovar_sugestao", "keyword", req.params.id, { term: k.term, est: k.est_monthly_cost }); }
  update("keywords", req.params.id, { term, product_id, group_id, intent, weight, status });
  audit(U(req), "palavra.editar", "keyword", req.params.id, req.body);
  return { ok: true };
}));
api.post("/keywords/bulk", MARKETING, wrap((req) => {
  const { ids: list, action } = req.body;
  for (const id of ids(list)) {
    if (action === "delete") { run("DELETE FROM keywords WHERE id=?", [id]); }
    else update("keywords", id, { status: action === "activate" ? "active" : action === "pause" ? "paused" : action === "reject" ? "rejected" : undefined });
  }
  audit(U(req), `palavra.${action}`, "keyword", ids(list).join(","));
  return { ok: true };
}));
api.post("/keywords/import", MARKETING, wrap((req) => {
  const rows = parseCsv(String(req.body.csv || ""));
  const products = all<any>("SELECT * FROM products");
  let created = 0;
  for (const r of rows) {
    const term = r.termo || r.term || r.palavra_chave; if (!term) continue;
    const p = products.find((x) => x.name.toLowerCase() === String(r.produto || r.product || "").toLowerCase());
    try { insert("keywords", { term, brand_id: 1, product_id: p?.id, intent: r.intencao || r.intent || "institucional", weight: Number(r.peso || r.weight || 3), status: r.status || "active", origin: "importacao" }); created++; } catch {}
  }
  audit(U(req), "palavra.importar", "keyword", "", { created });
  return { created, total: rows.length };
}));
api.get("/keywords/export.csv", wrap((req, res) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", "attachment; filename=palavras-chave.csv");
  res.send(toCsv(all("SELECT k.term termo, p.name produto, g.name grupo, k.intent intencao, k.weight peso, k.status FROM keywords k LEFT JOIN products p ON p.id=k.product_id LEFT JOIN keyword_groups g ON g.id=k.group_id")));
}));
api.post("/keywords/suggest", MARKETING, wrap(async (req) => { const r = await suggestKeywords(Number(req.body.brand_id || 1)); audit(U(req), "palavra.sugerir", "keyword", "", r); return r; }));
api.post("/keyword-groups", MARKETING, wrap((req) => ({ id: insert("keyword_groups", { name: req.body.name, brand_id: req.body.brand_id || 1 }) })));

// ---------------------------------------------------------------- Monitoramento
api.get("/monitors", wrap(() => all<any>("SELECT * FROM monitors ORDER BY id").map((m) => {
  const parsed = { ...m, geo: J(m.geo), keyword_ids: J(m.keyword_ids, []), devices: J(m.devices, []), days: J(m.days, []), hours: J(m.hours, []), intensify: J(m.intensify, []) };
  const st = get<any>("SELECT COUNT(*) n, SUM(status='done') done, SUM(status='failed') failed, SUM(status='queued') queued, SUM(cost) cost FROM serp_runs WHERE monitor_id=? AND scheduled_for>=?", [m.id, daysAgo(30)]);
  return { ...parsed, stats: st, sizing: monitorSizing(parsed) };
})));
const monitorFields = (b: any) => ({
  name: b.name, brand_id: b.brand_id || 1, project_id: b.project_id || null, keyword_ids: JSON.stringify(b.keyword_ids || []), geo: JSON.stringify(b.geo || { mode: "capitals" }),
  devices: JSON.stringify(b.devices || ["desktop", "mobile"]), frequency_minutes: Math.max(15, Number(b.frequency_minutes || 60)), days: JSON.stringify(b.days ?? [0, 1, 2, 3, 4, 5, 6]),
  hours: JSON.stringify(b.hours || []), priority: b.priority || 3, provider: b.provider || "demo", budget_daily: b.budget_daily || null, budget_monthly: b.budget_monthly || null,
  intensify: JSON.stringify(b.intensify || []), capture_screenshot: b.capture_screenshot || "ads_only",
});
api.post("/monitors", MARKETING, wrap((req) => { const id = insert("monitors", { ...monitorFields(req.body), status: "draft" }); audit(U(req), "monitor.criar", "monitor", id, req.body); return { id }; }));
api.put("/monitors/:id", MARKETING, wrap((req) => { update("monitors", req.params.id, monitorFields(req.body)); audit(U(req), "monitor.editar", "monitor", req.params.id, req.body); return { ok: true }; }));
api.post("/monitors/:id/status", MARKETING, wrap((req) => {
  const m = get<any>("SELECT * FROM monitors WHERE id=?", [req.params.id]);
  if (req.body.status === "active") {
    const prov = providerStatus().find((p) => p.id === m.provider);
    if (freeMode() && prov?.paid && !FREE_TIER_PROVIDERS.has(m.provider)) throw new Error(`Modo sem integrações pagas ativo: ${prov.label} é um fornecedor pago. Use SerpApi (plano gratuito), "Coleta assistida" ou desative o modo em Configurações.`);
    if (m.provider === "assistida") { update("monitors", req.params.id, { status: req.body.status, next_run_at: null }); audit(U(req), `monitor.${req.body.status}`, "monitor", req.params.id); return { ok: true }; }
    if (!prov?.configured) throw new Error(`Fornecedor ${prov?.label || m.provider} sem credenciais. Configure antes de ativar.`);
    if (!req.body.confirmSizing) { const parsed = { ...m, geo: J(m.geo), keyword_ids: J(m.keyword_ids, []), devices: J(m.devices, []), days: J(m.days, []), hours: J(m.hours, []) }; return { needsConfirmation: true, sizing: monitorSizing(parsed) }; }
  }
  update("monitors", req.params.id, { status: req.body.status, next_run_at: req.body.status === "active" ? nowIso() : null });
  audit(U(req), `monitor.${req.body.status}`, "monitor", req.params.id);
  return { ok: true };
}));
api.delete("/monitors/:id", MARKETING, wrap((req) => { update("monitors", req.params.id, { status: "archived" }); audit(U(req), "monitor.arquivar", "monitor", req.params.id); return { ok: true }; }));
api.post("/monitors/sizing", wrap((req) => monitorSizing({ geo: req.body.geo || { mode: "capitals" }, keyword_ids: req.body.keyword_ids || [], devices: req.body.devices || ["desktop"], frequency_minutes: req.body.frequency_minutes || 60, hours: req.body.hours || [], days: req.body.days || [0, 1, 2, 3, 4, 5, 6], provider: req.body.provider || "dataforseo" })));
api.get("/sizing/scenarios", wrap((req) => ({ presets: scenarioPresets(Number(req.query.keywords || 10), String(req.query.provider || "dataforseo")), base: sizing({ keywords: 10, locations: municipalityCount(), devices: 2, runsPerDay: 24, provider: String(req.query.provider || "dataforseo") }) })));
api.post("/sizing", wrap((req) => sizing(req.body)));
api.get("/geo/municipalities", wrap((req) => {
  const q = `%${req.query.q || ""}%`;
  return all("SELECT ibge, name, uf, region, capital, priority, tz FROM municipalities WHERE (name LIKE ? OR CAST(ibge AS TEXT) LIKE ?) " + (req.query.uf ? "AND uf=?" : "") + " ORDER BY priority DESC, name LIMIT 50", req.query.uf ? [q, q, req.query.uf] : [q, q]);
}));
api.post("/geo/scope-count", wrap((req) => ({ count: resolveScope(req.body).length })));

api.post("/runs/manual", MARKETING, wrap(async (req) => {
  const { term, ibge, devices = ["desktop"], provider = "demo", keyword_id } = req.body;
  if (!term || !ibge) throw new Error("Informe termo e município.");
  const b = budgetCheck();
  if (!b.ok) throw new Error(b.reason);
  const kw = keyword_id ? get<any>("SELECT * FROM keywords WHERE id=?", [keyword_id]) : get<any>("SELECT * FROM keywords WHERE term=?", [term]);
  const out: any[] = [];
  for (const d of devices) {
    const id = enqueueRun({ keywordId: kw?.id, term, brandId: kw?.brand_id || 1, ibge: Number(ibge), device: d, provider, manual: true, slot: nowIso().slice(0, 19) });
    if (id) out.push(await executeRun(id));
  }
  audit(U(req), "consulta.manual", "serp_run", out.map((o) => o?.id).join(","), { term, ibge, provider });
  return out;
}));
api.get("/runs", wrap((req) => {
  const w: string[] = ["1=1"], p: any[] = [];
  if (req.query.status) { w.push("r.status=?"); p.push(req.query.status); }
  if (req.query.monitor_id) { w.push("r.monitor_id=?"); p.push(req.query.monitor_id); }
  return all(`SELECT r.*, m.name municipality FROM serp_runs r LEFT JOIN municipalities m ON m.ibge=r.ibge WHERE ${w.join(" AND ")} ORDER BY r.id DESC LIMIT ?`, [...p, Number(req.query.limit || 100)]);
}));
api.get("/runs/:id", wrap((req) => {
  const r = get<any>("SELECT r.*, m.name municipality FROM serp_runs r LEFT JOIN municipalities m ON m.ibge=r.ibge WHERE r.id=?", [req.params.id]);
  if (!r) throw Object.assign(new Error("Consulta não encontrada"), { status: 404 });
  return { run: r, ads: all("SELECT a.*, adv.name advertiser FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id WHERE a.run_id=? ORDER BY a.position", [r.id]).map((a: any) => ({ ...a, semantic: J(a.semantic) })), evidence: all("SELECT * FROM evidence WHERE run_id=? ORDER BY id", [r.id]) };
}));
api.post("/scheduler/tick", ADMIN, wrap(async () => ({ enqueued: scheduleDueMonitors(), processed: await processQueue(200) })));

// ---------------------------------------------------------------- Anunciantes
api.get("/advertisers", wrap((req) => {
  const f = A.parseFilters(req.query);
  const stats = new Map(A.rankAdvertisers(f, 100000).map((a) => [a.id, a]));
  const alloc = new Map(allocate(f, "advertiser").map((a) => [a.key, a]));
  return all<any>("SELECT a.*, (SELECT COUNT(*) FROM cases c WHERE c.advertiser_id=a.id) cases FROM advertisers a ORDER BY COALESCE(a.score,0) DESC").map((a) => ({ ...a, score_breakdown: undefined, stats: stats.get(a.id) || null, impact: alloc.get(a.id) || null }));
}));
api.get("/advertisers/:id", wrap((req) => {
  const id = Number(req.params.id);
  const a = get<any>("SELECT * FROM advertisers WHERE id=?", [id]);
  if (!a) throw Object.assign(new Error("Anunciante não encontrado"), { status: 404 });
  const f = A.parseFilters({ ...req.query, advertiserIds: String(id) });
  const fAll = A.parseFilters(req.query);
  return {
    advertiser: { ...a, score_breakdown: J(a.score_breakdown, {}) }, recommendations: recommendations(a),
    domains: all("SELECT * FROM advertiser_domains WHERE advertiser_id=?", [id]), facts: all("SELECT * FROM advertiser_facts WHERE advertiser_id=? ORDER BY field, obtained_at DESC", [id]),
    contacts: all("SELECT * FROM advertiser_contacts WHERE advertiser_id=?", [id]), scoreHistory: all("SELECT at, score, level, breakdown FROM score_history WHERE advertiser_id=? ORDER BY at", [id]),
    cases: all("SELECT * FROM cases WHERE advertiser_id=? ORDER BY opened_at DESC", [id]), communications: all("SELECT id, case_id, kind, status, created_at, sent_at FROM communications WHERE advertiser_id=? ORDER BY created_at DESC", [id]),
    agreements: all("SELECT * FROM agreements WHERE advertiser_id=?", [id]), partner: get("SELECT * FROM partners WHERE advertiser_id=?", [id]),
    relationships: all("SELECT * FROM relationships WHERE from_id IN (?,?) OR to_id IN (?,?)", [a.name, a.primary_domain, a.name, a.primary_domain]),
    observations: A.explore(f, { limit: 30 }), series: A.timeseries(f), geo: A.geo(f, "uf").filter((g) => g.occurrences > 0),
    library: A.adLibrary(f).slice(0, 20), impact: allocate(fAll, "advertiser").find((x) => x.key === id) || null, lastOccurrence: lastOccurrence(id),
  };
}));
api.put("/advertisers/:id", MARKETING, wrap((req) => {
  const before = get<any>("SELECT * FROM advertisers WHERE id=?", [req.params.id]);
  const { name, legal_name, cnpj, website, country, sector, products_services, category, notes } = req.body;
  update("advertisers", req.params.id, { name, legal_name, cnpj, website, country, sector, products_services, category, notes });
  for (const [field, value] of Object.entries({ legal_name, cnpj, sector, country })) if (value !== undefined && value !== before[field]) insert("advertiser_facts", { advertiser_id: req.params.id, field, value, source: `Correção manual (${U(req).name})`, obtained_at: nowIso(), confidence: 1, validation: "validado", edited_by: U(req).id });
  if (category && category !== before.category) reclassifyAds(daysAgo(90));
  audit(U(req), "anunciante.editar", "advertiser", req.params.id, req.body);
  return { ok: true };
}));
api.put("/advertiser-facts/:id", MARKETING, wrap((req) => { update("advertiser_facts", req.params.id, { value: req.body.value, validation: req.body.validation, edited_by: U(req).id }); audit(U(req), "fato.validar", "advertiser_fact", req.params.id, req.body); return { ok: true }; }));
api.post("/advertisers/:id/contacts", MARKETING, wrap((req) => ({ id: insert("advertiser_contacts", { advertiser_id: req.params.id, ...req.body, source: req.body.source || `Cadastro manual (${U(req).name})`, obtained_at: nowIso(), confidence: req.body.confidence ?? 1, validation: "validado" }) })));
api.put("/contacts/:id", MARKETING, wrap((req) => { const { name, role, area, email, phone, validation, invalid } = req.body; update("advertiser_contacts", req.params.id, { name, role, area, email, phone, validation, invalid }); return { ok: true }; }));
api.post("/advertisers/:id/contact-finder", MARKETING, wrap((req) => findContact(U(req), Number(req.params.id), req.body || {})));
api.get("/advertisers/:id/contact-finder", MARKETING, wrap((req) => lookupHistory(Number(req.params.id))));
api.post("/advertisers/:id/contacts/suggested", MARKETING, wrap((req) => saveSuggestedContact(U(req), Number(req.params.id), req.body || {})));
api.delete("/contacts/:id", MARKETING, wrap((req) => { run("DELETE FROM advertiser_contacts WHERE id=?", [req.params.id]); return { ok: true }; }));
api.post("/advertisers/:id/enrich", MARKETING, wrap(async (req) => { const r = await enrichAdvertiser(Number(req.params.id)); audit(U(req), "anunciante.enriquecer", "advertiser", req.params.id, r); return r; }));
api.post("/advertisers/:id/domains", MARKETING, wrap((req) => { const d = normalizeDomain(req.body.domain); if (!d) throw new Error("Domínio inválido"); run("INSERT OR REPLACE INTO advertiser_domains (domain, advertiser_id, source, confidence, validated) VALUES (?,?,?,?,1)", [d, req.params.id, `Associação manual (${U(req).name})`, 1]); return { ok: true }; }));
api.post("/advertisers/:id/merge", MARKETING, wrap((req) => {
  const into = Number(req.body.into), from = Number(req.params.id);
  tx(() => { run("UPDATE ads SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("UPDATE advertiser_domains SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("UPDATE advertiser_facts SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("UPDATE advertiser_contacts SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("UPDATE cases SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("UPDATE communications SET advertiser_id=? WHERE advertiser_id=?", [into, from]); run("DELETE FROM advertisers WHERE id=?", [from]); });
  audit(U(req), "anunciante.mesclar", "advertiser", from, { into });
  return { ok: true };
}));
api.post("/advertisers/:id/open-case", MARKETING, wrap((req) => {
  const id = Number(req.params.id);
  const open = get<any>("SELECT id FROM cases WHERE advertiser_id=? AND status NOT IN ('resolvido','arquivado')", [id]);
  if (open) return { caseId: open.id, existing: true };
  const caseId = insert("cases", { advertiser_id: id, status: "aberto", opened_at: nowIso(), last_occurrence_at: lastOccurrence(id)?.observed_at, owner_id: U(req).id });
  caseEvent(caseId, "caso_aberto_manual", U(req));
  createCommunication(caseId, req.body.kind || "amigavel", U(req));
  audit(U(req), "caso.abrir", "case", caseId);
  return { caseId };
}));
api.get("/relationships", wrap(() => all("SELECT * FROM relationships ORDER BY status, confidence DESC")));
api.put("/relationships/:id", MARKETING, wrap((req) => { update("relationships", req.params.id, { status: req.body.status }); audit(U(req), "relacionamento.revisar", "relationship", req.params.id, req.body); return { ok: true }; }));
api.post("/relationships", MARKETING, wrap((req) => ({ id: insert("relationships", { ...req.body, source: `Manual (${U(req).name})`, confidence: 1, status: "confirmado" }) })));
api.post("/relationships/detect", MARKETING, wrap(() => detectRelationships()));
api.post("/scores/recompute", MARKETING, wrap((req) => { const r = computeScores({ windowDays: req.body.windowDays }); audit(U(req), "score.recalcular", "advertiser", "", r); return r; }));

// ---------------------------------------------------------------- Evidências
api.get("/evidence", wrap((req) => {
  const w: string[] = ["1=1"], p: any[] = [];
  if (req.query.kind) { w.push("e.kind=?"); p.push(req.query.kind); }
  if (req.query.status) { w.push("e.status=?"); p.push(req.query.status); }
  if (req.query.advertiser_id) { w.push("e.run_id IN (SELECT run_id FROM ads WHERE advertiser_id=?)"); p.push(req.query.advertiser_id); }
  if (req.query.q) { w.push("(e.uid LIKE ? OR e.sha256 LIKE ? OR r.term LIKE ?)"); p.push(`%${req.query.q}%`, `%${req.query.q}%`, `%${req.query.q}%`); }
  return all(`SELECT e.*, r.term, r.uf, r.device, r.provider, m.name municipality, r.finished_at,
      (SELECT GROUP_CONCAT(DISTINCT adv.name) FROM ads a JOIN advertisers adv ON adv.id=a.advertiser_id WHERE a.run_id=e.run_id AND a.is_own=0) advertisers
    FROM evidence e LEFT JOIN serp_runs r ON r.id=e.run_id LEFT JOIN municipalities m ON m.ibge=r.ibge WHERE ${w.join(" AND ")} ORDER BY e.id DESC LIMIT ?`, [...p, Number(req.query.limit || 200)]);
}));
api.get("/evidence/:id", wrap((req) => {
  const e = get<any>("SELECT * FROM evidence WHERE id=?", [req.params.id]);
  if (!e) throw Object.assign(new Error("Evidência não encontrada"), { status: 404 });
  audit(U(req), "evidencia.visualizar", "evidence", e.uid);
  const r = e.run_id ? get<any>("SELECT r.*, m.name municipality FROM serp_runs r LEFT JOIN municipalities m ON m.ibge=r.ibge WHERE r.id=?", [e.run_id]) : null;
  return { evidence: e, run: r, related: all("SELECT id, uid, kind, status, mime FROM evidence WHERE run_id=? AND id!=?", [e.run_id, e.id]), ads: r ? all("SELECT a.*, adv.name advertiser FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id WHERE a.run_id=? ORDER BY position", [r.id]).map((a: any) => ({ ...a, semantic: J(a.semantic) })) : [], access: all("SELECT at, user_name, action FROM audit_log WHERE entity='evidence' AND entity_id=? ORDER BY id DESC LIMIT 30", [e.uid]) };
}));
api.get("/evidence/:id/file", wrap((req, res) => {
  const e = get<any>("SELECT * FROM evidence WHERE id=?", [req.params.id]);
  if (!e || e.status === "expurgada") { res.status(404).json({ error: "Arquivo indisponível" }); return; }
  if (req.query.download) { audit(U(req), "evidencia.download", "evidence", e.uid); res.setHeader("Content-Disposition", `attachment; filename=${e.uid}.${e.path.split(".").pop()}`); }
  res.setHeader("Content-Type", e.mime); res.setHeader("X-Content-SHA256", e.sha256);
  if (e.mime === "text/html") res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
  fs.createReadStream(evidencePath(e)).pipe(res);
}));
api.post("/evidence/:id/verify", wrap((req) => verifyEvidence(Number(req.params.id), U(req))));
api.post("/evidence/verify-all", ADMIN, wrap((req) => { const r = verifyAllEvidence(); audit(U(req), "evidencia.verificar_todas", "evidence", "", { total: r.total, ok: r.ok }); return r; }));
api.post("/evidence/:id/legal-hold", requireRole("juridico", "marketing"), wrap((req) => { update("evidence", req.params.id, { legal_hold: req.body.hold ? 1 : 0 }); audit(U(req), "evidencia.preservacao_legal", "evidence", req.params.id, req.body); return { ok: true }; }));
api.get("/evidence-export", wrap(async (req, res) => {
  const list = ids(req.query.ids);
  const rows = list.length ? all<any>(`SELECT e.*, r.term, r.uf, r.device, r.provider, r.provider_request_id, r.requested_location, r.observed_location, r.finished_at FROM evidence e LEFT JOIN serp_runs r ON r.id=e.run_id WHERE e.id IN (${list.join(",")})`) : [];
  audit(U(req), "evidencia.exportar_lote", "evidence", list.join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", "attachment; filename=manifesto-evidencias.csv");
  res.send(toCsv(rows.map((r) => ({ id: r.uid, tipo: KIND_LABEL[r.kind], status: r.status, sintetica: r.synthetic ? "SIM" : "não", capturado_em: r.captured_at, sha256: r.sha256, cadeia: r.chain_hash, carimbo_tempo: r.tsa_status, termo: r.term, uf: r.uf, dispositivo: r.device, fornecedor: r.provider, id_requisicao: r.provider_request_id, local_solicitado: r.requested_location, local_observado: r.observed_location, arquivo: `/api/evidence/${r.id}/file?download=1` }))));
}));

// ---------------------------------------------------------------- Parceiros
api.get("/partners", wrap(() => all<any>("SELECT p.*, adv.name advertiser FROM partners p LEFT JOIN advertisers adv ON adv.id=p.advertiser_id ORDER BY p.name").map((p) => ({ ...p, domains: J(p.domains, []), products: J(p.products, []), territories: J(p.territories, []), allowed_keywords: J(p.allowed_keywords, []), restricted_keywords: J(p.restricted_keywords, []), documents: J(p.documents, []), history: all("SELECT ph.*, u.name user FROM partner_history ph LEFT JOIN users u ON u.id=ph.user_id WHERE partner_id=? ORDER BY at DESC", [p.id]), occurrences: get<any>("SELECT COUNT(*) n, SUM(partner_status!='autorizado') violations FROM ads WHERE partner_id=? AND observed_at>=?", [p.id, daysAgo(30)]) }))));
const partnerFields = (b: any) => ({ name: b.name, advertiser_id: b.advertiser_id || null, kind: b.kind || "canal", domains: JSON.stringify((b.domains || []).map(normalizeDomain).filter(Boolean)), products: JSON.stringify(b.products || []), territories: JSON.stringify(b.territories || []), allowed_keywords: JSON.stringify(b.allowed_keywords || []), restricted_keywords: JSON.stringify(b.restricted_keywords || []), may_be_above_brand: b.may_be_above_brand ? 1 : 0, max_position: b.max_position || null, valid_from: b.valid_from || null, valid_to: b.valid_to || null, documents: JSON.stringify(b.documents || []), exceptions: b.exceptions || null, status: b.status || "ativo" });
api.post("/partners", MARKETING, wrap((req) => { const id = insert("partners", partnerFields(req.body)); insert("partner_history", { partner_id: id, user_id: U(req).id, at: nowIso(), change: JSON.stringify({ criado: req.body }) }); const rc = reclassifyAds(daysAgo(30)); audit(U(req), "parceiro.criar", "partner", id, req.body); return { id, reclassified: rc }; }));
api.put("/partners/:id", MARKETING, wrap((req) => { const before = get<any>("SELECT * FROM partners WHERE id=?", [req.params.id]); const next = partnerFields(req.body); update("partners", req.params.id, next); const diff = Object.fromEntries(Object.entries(next).filter(([k, v]) => String(before[k] ?? "") !== String(v ?? "")).map(([k, v]) => [k, { de: before[k], para: v }])); insert("partner_history", { partner_id: req.params.id, user_id: U(req).id, at: nowIso(), change: JSON.stringify(diff) }); const rc = reclassifyAds(daysAgo(30)); audit(U(req), "parceiro.editar", "partner", req.params.id, diff); return { ok: true, reclassified: rc }; }));
api.put("/ads/:id/partner-status", MARKETING, wrap((req) => { update("ads", req.params.id, { partner_status: req.body.status }); audit(U(req), "ocorrencia.revisao_manual", "ad", req.params.id, req.body); return { ok: true }; }));

// ---------------------------------------------------------------- Aprovações, casos e comunicações
api.get("/approvals", wrap((req) => {
  const st = req.query.status === "historico" ? "('enviado','simulado','rejeitado','arquivado','falha_envio')" : "('pendente','revisao_juridica','revalidacao','bloqueado_modelo','pausado','falha_envio')";
  const fin = new Map(allocate(A.parseFilters({}), "advertiser").map((a) => [a.key, a]));
  return all<any>(`SELECT cm.id, cm.kind, cm.stage, cm.status, cm.due_at, cm.created_at, cm.sent_at, cm.assignee_role, cm.case_id, adv.id advertiser_id, adv.name advertiser, adv.score, adv.score_level, adv.is_demo, c.recurrence,
      u.name approver, (SELECT COUNT(*) FROM ads a WHERE a.advertiser_id=adv.id AND a.is_own=0) occurrences, json_array_length(cm.attachments) evidences
    FROM communications cm JOIN advertisers adv ON adv.id=cm.advertiser_id JOIN cases c ON c.id=cm.case_id LEFT JOIN users u ON u.id=cm.approved_by WHERE cm.status IN ${st} ORDER BY cm.created_at DESC LIMIT 300`)
    .map((r) => ({ ...r, impact: fin.get(r.advertiser_id)?.extraSpend ?? null }));
}));
api.get("/communications/:id", wrap((req) => {
  const cm = get<any>("SELECT * FROM communications WHERE id=?", [req.params.id]);
  if (!cm) throw Object.assign(new Error("Comunicação não encontrada"), { status: 404 });
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [cm.advertiser_id]);
  const c = get<any>("SELECT * FROM cases WHERE id=?", [cm.case_id]);
  const tpl = cm.template_id ? get<any>("SELECT id, kind, version, name, status FROM templates WHERE id=?", [cm.template_id]) : null;
  const atts = J<number[]>(cm.attachments, []).map((id) => get<any>("SELECT id, uid, kind, mime, sha256, status, synthetic, captured_at FROM evidence WHERE id=?", [id])).filter(Boolean);
  const shot = atts.find((a) => a.mime.startsWith("image/"));
  const lastAd = get<any>("SELECT a.*, m.name municipality FROM ads a LEFT JOIN municipalities m ON m.ibge=a.ibge WHERE a.advertiser_id=? AND a.is_own=0 ORDER BY observed_at DESC LIMIT 1", [cm.advertiser_id]);
  return {
    communication: { ...cm, recipients: J(cm.recipients, []), cc: J(cm.cc, []), revalidation: J(cm.revalidation), legalBlocks: legalBlocks(cm.body) }, advertiser: adv, case: c, template: tpl, attachments: atts, screenshot: shot || null, lastAd,
    history: all("SELECT ce.*, u.name user FROM case_events ce LEFT JOIN users u ON u.id=ce.user_id WHERE case_id=? ORDER BY at DESC LIMIT 30", [cm.case_id]),
    previous: all("SELECT id, kind, status, sent_at FROM communications WHERE case_id=? AND id!=? ORDER BY created_at", [cm.case_id, cm.id]),
    agreements: all("SELECT * FROM agreements WHERE advertiser_id=?", [cm.advertiser_id]),
    contacts: all("SELECT * FROM advertiser_contacts WHERE advertiser_id=? AND invalid=0", [cm.advertiser_id]),
    impact: allocate(A.parseFilters({}), "advertiser").find((a) => a.key === cm.advertiser_id) || null,
  };
}));
api.post("/communications/:id/approve", MARKETING, wrap((req) => approveAndSend(Number(req.params.id), U(req), { force: !!req.body.force, justification: req.body.justification })));
api.put("/communications/:id", MARKETING, wrap((req) => editCommunication(Number(req.params.id), U(req), req.body)));
api.post("/communications/:id/decide", MARKETING, wrap((req) => decide(Number(req.params.id), U(req), req.body.action, req.body.reason)));
api.post("/communications/:id/revalidate", MARKETING, wrap((req) => revalidate(Number(req.params.id))));
api.get("/cases", wrap(() => all("SELECT c.*, adv.name advertiser, adv.score, adv.score_level, adv.is_demo, (SELECT COUNT(*) FROM communications cm WHERE cm.case_id=c.id AND cm.status IN ('enviado','simulado')) sent, (SELECT kind FROM communications cm WHERE cm.case_id=c.id ORDER BY created_at DESC LIMIT 1) last_kind FROM cases c JOIN advertisers adv ON adv.id=c.advertiser_id ORDER BY c.opened_at DESC")));
api.get("/cases/:id", wrap((req) => {
  const c = get<any>("SELECT c.*, adv.name advertiser FROM cases c JOIN advertisers adv ON adv.id=c.advertiser_id WHERE c.id=?", [req.params.id]);
  return { case: c, events: all("SELECT ce.*, u.name user FROM case_events ce LEFT JOIN users u ON u.id=ce.user_id WHERE case_id=? ORDER BY at", [c.id]), communications: all("SELECT * FROM communications WHERE case_id=? ORDER BY created_at", [c.id]), agreement: c.agreement_id ? get("SELECT * FROM agreements WHERE id=?", [c.agreement_id]) : null };
}));
api.post("/cases/:id/status", MARKETING, wrap((req) => { setCaseStatus(Number(req.params.id), req.body.status, U(req), req.body.note); return { ok: true }; }));
api.post("/cases/:id/communication", MARKETING, wrap((req) => ({ id: createCommunication(Number(req.params.id), req.body.kind, U(req)) })));

api.get("/templates", wrap(() => all("SELECT t.*, u.name approver FROM templates t LEFT JOIN users u ON u.id=t.approved_by ORDER BY kind, version DESC")));
api.post("/templates", MARKETING, wrap((req) => {
  const { kind, name, subject, body } = req.body;
  const last = get<any>("SELECT * FROM templates WHERE kind=? ORDER BY version DESC LIMIT 1", [kind]);
  if (COMM_KIND[kind]?.legal && last?.status === "aprovado" && legalBlocks(last.body) !== legalBlocks(body) && !["juridico", "admin"].includes(U(req).role)) throw new Error("Trechos jurídicos protegidos só podem ser alterados pelo Jurídico.");
  const id = insert("templates", { kind, name: name || COMM_KIND[kind]?.label, subject, body, version: (last?.version || 0) + 1, status: "rascunho", created_by: U(req).id });
  audit(U(req), "modelo.nova_versao", "template", id, { kind });
  return { id };
}));
api.post("/templates/:id/approve", requireRole("juridico"), wrap((req) => { update("templates", req.params.id, { status: "aprovado", approved_by: U(req).id, approved_at: nowIso() }); audit(U(req), "modelo.validar", "template", req.params.id); return { ok: true }; }));

// ---------------------------------------------------------------- Acordos
api.get("/agreements", wrap(() => all<any>("SELECT ag.*, adv.name advertiser FROM agreements ag JOIN advertisers adv ON adv.id=ag.advertiser_id ORDER BY ag.signed_at DESC").map((a) => {
  const before = get<any>("SELECT COUNT(*) n FROM ads WHERE advertiser_id=? AND is_own=0 AND observed_at < ? AND observed_at >= ?", [a.advertiser_id, a.signed_at, new Date(new Date(a.signed_at).getTime() - 30 * 86400000).toISOString()]).n;
  const after = get<any>("SELECT COUNT(*) n FROM ads WHERE advertiser_id=? AND is_own=0 AND observed_at >= ?", [a.advertiser_id, a.signed_at]).n;
  return { ...a, keywords: J(a.keywords, []), territories: J(a.territories, []), documents: J(a.documents, []), responsible: J(a.responsible, []), negotiation_log: J(a.negotiation_log, []), occurrencesBefore30d: before, occurrencesAfter: after };
})));
api.post("/agreements", MARKETING, wrap((req) => {
  const b = req.body;
  const id = insert("agreements", { advertiser_id: b.advertiser_id, case_id: b.case_id || null, signed_at: b.signed_at || nowIso(), responsible: JSON.stringify(b.responsible || []), keywords: JSON.stringify(b.keywords || []), commitments: b.commitments, deadline: b.deadline, territories: JSON.stringify(b.territories || []), documents: JSON.stringify(b.documents || []), conditions: b.conditions, status: "ativo", negotiation_log: JSON.stringify([{ at: nowIso(), event: "acordo_registrado", user: U(req).name }]) });
  if (b.case_id) { update("cases", b.case_id, { agreement_id: id }); setCaseStatus(b.case_id, "resolvido", U(req), "Acordo registrado"); }
  audit(U(req), "acordo.registrar", "agreement", id, b);
  return { id };
}));
api.put("/agreements/:id", MARKETING, wrap((req) => {
  const a = get<any>("SELECT * FROM agreements WHERE id=?", [req.params.id]);
  const log = J<any[]>(a.negotiation_log, []);
  if (req.body.logEntry) log.push({ at: nowIso(), event: req.body.logEntry, user: U(req).name });
  update("agreements", req.params.id, { status: req.body.status, commitments: req.body.commitments, deadline: req.body.deadline, conditions: req.body.conditions, negotiation_log: JSON.stringify(log) });
  audit(U(req), "acordo.editar", "agreement", req.params.id, req.body);
  return { ok: true };
}));

// ---------------------------------------------------------------- Alertas e notificações
api.get("/alerts", wrap((req) => all(`SELECT * FROM alerts ${req.query.unread ? "WHERE read_at IS NULL" : ""} ORDER BY created_at DESC LIMIT 200`)));
api.post("/alerts/read", wrap((req) => { const list = ids(req.body.ids); if (list.length) run(`UPDATE alerts SET read_at=? WHERE id IN (${list.join(",")})`, [nowIso()]); else run("UPDATE alerts SET read_at=? WHERE read_at IS NULL", [nowIso()]); return { ok: true }; }));
api.get("/notification-rules", wrap(() => all<any>("SELECT * FROM notification_rules").map((r) => ({ ...r, channels: J(r.channels, []), recipients: J(r.recipients, []) }))));
api.post("/notification-rules", ADMIN, wrap((req) => ({ id: insert("notification_rules", { trigger: req.body.trigger, channels: JSON.stringify(req.body.channels || ["app"]), recipients: JSON.stringify(req.body.recipients || []), min_severity: req.body.min_severity || "baixa", digest_minutes: req.body.digest_minutes || 0, enabled: 1 }) })));
api.put("/notification-rules/:id", ADMIN, wrap((req) => { update("notification_rules", req.params.id, { trigger: req.body.trigger, channels: JSON.stringify(req.body.channels || []), recipients: JSON.stringify(req.body.recipients || []), min_severity: req.body.min_severity, digest_minutes: req.body.digest_minutes, enabled: req.body.enabled ? 1 : 0 }); return { ok: true }; }));
api.delete("/notification-rules/:id", ADMIN, wrap((req) => { run("DELETE FROM notification_rules WHERE id=?", [req.params.id]); return { ok: true }; }));

// ---------------------------------------------------------------- Assistente
api.post("/assistant", wrap(async (req) => { const r = await ask(String(req.body.question || "").slice(0, 2000), req.body.history || []); audit(U(req), "assistente.pergunta", "assistant", "", { q: String(req.body.question).slice(0, 200), engine: r.engine }); return r; }));

// ---------------------------------------------------------------- Relatórios
api.get("/reports/:kind", wrap(async (req, res) => {
  const f = A.parseFilters(req.query);
  const r = await buildReport(String(req.params.kind), String(req.query.format || "pdf"), f, { advertiserId: req.query.advertiserId ? Number(req.query.advertiserId) : undefined });
  audit(U(req), "relatorio.gerar", "report", req.params.kind, { format: req.query.format, advertiserId: req.query.advertiserId });
  res.setHeader("Content-Type", r.mime); res.setHeader("Content-Disposition", `attachment; filename="${r.filename}"`); res.send(r.data);
}));
api.get("/report-schedules", wrap(() => all<any>("SELECT * FROM report_schedules").map((s) => ({ ...s, recipients: J(s.recipients, []), filters: J(s.filters, {}) }))));
api.post("/report-schedules", MARKETING, wrap((req) => ({ id: insert("report_schedules", { name: req.body.name, kind: req.body.kind, format: req.body.format || "pdf", frequency: req.body.frequency || "semanal", recipients: JSON.stringify(req.body.recipients || []), filters: JSON.stringify(req.body.filters || {}), enabled: 1, next_at: nowIso() }) })));
api.delete("/report-schedules/:id", MARKETING, wrap((req) => { run("DELETE FROM report_schedules WHERE id=?", [req.params.id]); return { ok: true }; }));

// ---------------------------------------------------------------- Configurações
api.get("/settings", wrap(() => ({ settings: allSettings(), defaults: DEFAULT_SETTINGS, providers: providerStatus(), ai: aiStatus(), deliveryMode: deliveryMode(), env: { tsa: !!process.env.TSA_URL, smtp: !!process.env.SMTP_URL, teams: !!process.env.TEAMS_WEBHOOK_URL, webhook: !!process.env.ALERT_WEBHOOK_URL, whatsapp: !!process.env.WHATSAPP_TOKEN } })));
api.put("/settings/:key", ADMIN, wrap((req) => {
  const key = String(req.params.key);
  if (!(key in DEFAULT_SETTINGS)) throw new Error("Chave inválida");
  setSetting(key, req.body);
  audit(U(req), "config.alterar", "settings", req.params.key, req.body);
  if (req.params.key === "score") computeScores();
  return { ok: true };
}));
api.get("/brands", wrap(() => ({ brands: all<any>("SELECT * FROM brands").map((b) => ({ ...b, own_domains: J(b.own_domains, []), aliases: J(b.aliases, []) })), products: all("SELECT * FROM products"), projects: all("SELECT * FROM projects") })));
api.post("/brands", ADMIN, wrap((req) => ({ id: insert("brands", { company: req.body.company, name: req.body.name, own_domains: JSON.stringify(req.body.own_domains || []), aliases: JSON.stringify(req.body.aliases || []) }) })));
api.put("/brands/:id", ADMIN, wrap((req) => { update("brands", req.params.id, { company: req.body.company, name: req.body.name, own_domains: JSON.stringify(req.body.own_domains || []), aliases: JSON.stringify(req.body.aliases || []) }); audit(U(req), "marca.editar", "brand", req.params.id, req.body); return { ok: true }; }));
api.post("/products", ADMIN, wrap((req) => ({ id: insert("products", { brand_id: req.body.brand_id || 1, name: req.body.name, avg_ticket: req.body.avg_ticket, avg_arr: req.body.avg_arr }) })));
api.post("/projects", ADMIN, wrap((req) => ({ id: insert("projects", { name: req.body.name, brand_id: req.body.brand_id || 1, budget_monthly: req.body.budget_monthly }) })));
api.get("/users", ADMIN, wrap(() => all("SELECT id, name, email, role, active, created_at FROM users")));
api.post("/users", ADMIN, wrap((req) => { const id = createUser(req.body.name, req.body.email, req.body.role, req.body.password); audit(U(req), "usuario.criar", "user", id, { email: req.body.email, role: req.body.role }); return { id }; }));
api.put("/users/:id", ADMIN, wrap((req) => { update("users", req.params.id, { name: req.body.name, role: req.body.role, active: req.body.active === undefined ? undefined : req.body.active ? 1 : 0, password_hash: req.body.password ? hashPassword(req.body.password) : undefined }); audit(U(req), "usuario.editar", "user", req.params.id, { role: req.body.role, active: req.body.active }); return { ok: true }; }));
api.put("/me/password", wrap((req) => { if (String(req.body.password || "").length < 10) throw new Error("A senha deve ter ao menos 10 caracteres."); update("users", U(req).id, { password_hash: hashPassword(req.body.password) }); audit(U(req), "usuario.trocar_senha", "user", U(req).id); return { ok: true }; }));

// ---------------------------------------------------------------- Auditoria e saúde
api.get("/audit", wrap((req) => all(`SELECT * FROM audit_log ${req.query.q ? "WHERE action LIKE ? OR entity LIKE ? OR user_name LIKE ?" : ""} ORDER BY id DESC LIMIT 500`, req.query.q ? [`%${req.query.q}%`, `%${req.query.q}%`, `%${req.query.q}%`] : [])));
api.get("/audit/verify", ADMIN, wrap(() => verifyAuditChain()));
api.get("/health", wrap(() => {
  const since = daysAgo(1);
  return {
    scheduler: schedulerState, queue: queueStats(), budget: budgetCheck(),
    providers: all("SELECT provider, COUNT(*) total, SUM(status='done') done, SUM(status='failed') failed, SUM(capture_status='incompleta') incomplete, AVG((julianday(finished_at)-julianday(started_at))*86400) avg_s, SUM(cost) cost FROM serp_runs WHERE scheduled_for>=? GROUP BY provider", [since]),
    providerStatus: providerStatus(), recentErrors: all("SELECT id, provider, term, uf, device, error, finished_at FROM serp_runs WHERE status='failed' ORDER BY id DESC LIMIT 20"),
    hourly: all("SELECT substr(finished_at,1,13) h, COUNT(*) n, SUM(status='failed') f FROM serp_runs WHERE finished_at>=? GROUP BY h ORDER BY h", [since]),
    ai: aiStatus(), aiUsage: all("SELECT feature, COUNT(*) calls, SUM(input_tokens) input, SUM(output_tokens) output, SUM(cost_usd) cost FROM ai_usage WHERE at>=? GROUP BY feature", [nowIso().slice(0, 7)]),
    evidence: get("SELECT COUNT(*) n, SUM(size) bytes, SUM(status='incompleta') incomplete, SUM(synthetic) synthetic, SUM(legal_hold) held FROM evidence"),
    db: { runs: get<any>("SELECT COUNT(*) n FROM serp_runs").n, ads: get<any>("SELECT COUNT(*) n FROM ads").n }, delivery: deliveryMode(),
  };
}));
