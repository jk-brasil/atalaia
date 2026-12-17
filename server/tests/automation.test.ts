// Fontes automáticas sem custo: cota gratuita SerpApi, API Google Ads, caixa de relatórios de leilão, Transparência.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atalaia-auto-"));
process.env.DATA_DIR = tmp;
fs.symlinkSync(path.resolve("data/geo"), path.join(tmp, "geo"));
process.env.DB_PATH = path.join(tmp, "test.db");
process.env.DELIVERY_MODE = "outbox";
process.env.ADMIN_PASSWORD = "test-admin";
delete process.env.TSA_URL;
for (const k of ["SERPAPI_KEY", "IMAP_HOST", "GOOGLE_ADS_DEVELOPER_TOKEN"]) delete process.env[k];

const db = await import("../db.ts");
const util = await import("../util.ts");
const { bootstrap } = await import("../bootstrap.ts");
const quota = await import("../quota.ts");
const gads = await import("../googleads.ts");
const mailbox = await import("../mailbox.ts");
const tc = await import("../transparency.ts");

before(() => { bootstrap(); });

const json = (body: any, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

test("Cota gratuita: contagem mensal, reserva e limite horário", () => {
  util.setSetting("plan", { freeMode: true });
  util.setSetting("automation", { freeQuota: { serpapi: 20, reservePct: 25, perHour: 50 } });
  assert.match(String(quota.freeModeBlock("dataforseo")), /fornecedor pago/);
  assert.equal(quota.freeModeBlock("serpapi", "serp", 15), null);       // 20 − reserva 5 = 15
  assert.match(String(quota.freeModeBlock("serpapi", "serp", 16)), /Cota gratuita do mês insuficiente/);
  for (let i = 0; i < 15; i++) quota.recordUsage("serpapi", "serp");
  assert.match(String(quota.freeModeBlock("serpapi", "serp")), /insuficiente/); // SERP não invade a reserva
  assert.equal(quota.freeModeBlock("serpapi", "transparency", 5), null);       // reserva disponível para Transparência
  util.setSetting("automation", { freeQuota: { serpapi: 1000, reservePct: 0, perHour: 16 } });
  assert.match(String(quota.freeModeBlock("serpapi", "serp", 2)), /Limite horário/);
  util.setSetting("plan", { freeMode: false });
  assert.equal(quota.freeModeBlock("dataforseo"), null);
  db.run("DELETE FROM api_usage");
});

test("Cota gratuita: plano de monitor automático cabe no orçamento", () => {
  util.setSetting("automation", { freeQuota: { serpapi: 250, reservePct: 15, perHour: 50 } });
  const p = quota.freeMonitorPlan({ keywords: 4 });
  assert.equal(p.budget, 212);
  assert.ok(p.perRun * p.runsPerMonth <= p.budget);
  assert.ok(p.frequencyMinutes! >= 15);
  assert.deepEqual(p.geo, { mode: "priority", samplePerRun: 1 });
});

test("Account API do SerpApi reduz o saldo quando o plano informa menos buscas restantes", async () => {
  process.env.SERPAPI_KEY = "k";
  quota._resetAccountCache();
  await quota.refreshSerpapiAccount((async () => json({ plan_name: "Free Plan", searches_per_month: 250, plan_searches_left: 7, this_month_usage: 243 })) as any, true);
  assert.equal(quota.serpapiQuota().remaining, 7);
  quota._resetAccountCache();
  delete process.env.SERPAPI_KEY;
});

test("Google Ads: OAuth + searchStream gravam métricas oficiais e alimentam media_metrics", async () => {
  Object.assign(process.env, { GOOGLE_ADS_DEVELOPER_TOKEN: "dev", GOOGLE_ADS_CLIENT_ID: "cid", GOOGLE_ADS_CLIENT_SECRET: "sec", GOOGLE_ADS_REFRESH_TOKEN: "ref", GOOGLE_ADS_CUSTOMER_ID: "123-456-7890", GOOGLE_ADS_LOGIN_CUSTOMER_ID: "111-222-3333" });
  gads._resetGoogleAdsToken();
  const cwb = db.get<any>("SELECT ibge, name, uf FROM municipalities WHERE name='Curitiba' AND uf='PR'");
  const calls: any[] = [];
  const f = async (url: string, init: any) => {
    calls.push({ url, init });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "at", expires_in: 3600 });
    const q = JSON.parse(init.body).query as string;
    assert.equal(init.headers["developer-token"], "dev");
    assert.equal(init.headers["login-customer-id"], "1112223333");
    assert.match(url, /customers\/1234567890\/googleAds:searchStream$/);
    if (q.includes("FROM geo_target_constant")) return json([{ results: [{ geoTargetConstant: { id: "1001773", name: "Curitiba", canonicalName: "Curitiba,State of Parana,Brazil" } }] }]);
    if (q.includes("FROM geographic_view")) return json([{ results: [{ segments: { date: "2026-12-01", geoTargetCity: "geoTargetConstants/1001773" }, metrics: { impressions: "100", clicks: "30", costMicros: "45000000" } }] }]);
    if (q.includes("segments.hour")) return json([{ results: [{ segments: { date: "2026-12-01", hour: 10 }, metrics: { impressions: "50", clicks: "10", costMicros: "20000000" } }] }]);
    if (q.includes("search_term_view")) return json([{ results: [{ segments: { date: "2026-12-01" }, searchTermView: { searchTerm: "senior erp" }, metrics: { impressions: "80", clicks: "20", costMicros: "30000000" } }] }]);
    return json([{ results: [
      { segments: { date: "2026-12-01", device: "DESKTOP" }, campaign: { name: "Marca" }, metrics: { impressions: "1000", clicks: "300", costMicros: "450000000", conversions: 12, searchImpressionShare: 0.8, searchTopImpressionShare: 0.7, searchAbsoluteTopImpressionShare: 0.5, searchRankLostImpressionShare: 0.15, searchBudgetLostImpressionShare: 0.05 } },
      { segments: { date: "2026-12-01", device: "MOBILE" }, campaign: { name: "Marca" }, metrics: { impressions: "500", clicks: "100", costMicros: "100000000", conversions: 3, searchImpressionShare: 0.6 } },
    ] }]);
  };
  util.setSetting("automation", { googleAds: { campaignFilter: "Marca'x" } });
  const r = await gads.syncGoogleAds({ from: "2026-12-01", to: "2026-12-01", fetchImpl: f as any });
  assert.equal(r.daily, 2);
  const gaqlBodies = calls.filter((c) => c.url.includes("searchStream")).map((c) => JSON.parse(c.init.body).query);
  assert.ok(gaqlBodies.every((q: string) => !q.includes("Marca'x")), "filtro de campanha escapado");
  const d = db.get<any>("SELECT * FROM gads_daily WHERE device='desktop'");
  assert.equal(d.cost, 450); assert.equal(d.impression_share, 0.8); assert.equal(d.rank_lost_is, 0.15);
  const g = db.get<any>("SELECT * FROM gads_geo");
  assert.equal(g.ibge, cwb.ibge); assert.equal(g.cost, 45);
  assert.equal(db.get<any>("SELECT cost FROM gads_hourly WHERE hour=10").cost, 20);
  const mm = db.all<any>("SELECT * FROM media_metrics WHERE source='google_ads' ORDER BY device");
  assert.equal(mm.length, 2);
  assert.equal(mm[0].cost, 450);
  // idempotente: reexecutar não duplica
  await gads.syncGoogleAds({ from: "2026-12-01", to: "2026-12-01", fetchImpl: f as any });
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM media_metrics WHERE source='google_ads'").n, 2);
  const s = gads.googleAdsSummary();
  assert.equal(s.isDemo, false); assert.equal(s.totals!.clicks, 400);
});

test("Google Ads: erro da API vira mensagem legível", async () => {
  gads._resetGoogleAdsToken();
  const f = async (url: string) => url.includes("oauth2") ? json({ access_token: "at" }) : json([{ error: { code: 403, message: "PERMISSION_DENIED", details: [{ errors: [{ message: "Developer token is not approved." }] }] } }], 403);
  await assert.rejects(gads.gaql("SELECT campaign.id FROM campaign", f as any), /Developer token is not approved/);
});

const AUCTION_CSV = [
  "Relatório de informações do leilão", "1 de dezembro de 2026 - 7 de dezembro de 2026",
  "Domínio do URL de visualização,Parcela de impressões,Taxa de sobreposição,Taxa de posição acima,Taxa de topo da página,Taxa da parte superior absoluta da página,Parcela de superação",
  "Você,\"70,00%\",--,--,\"80,00%\",\"50,00%\",--",
  "rival-email.example,\"20,00%\",\"30,00%\",\"40,00%\",\"70,00%\",\"20,00%\",\"10,00%\"",
].join("\n");
const eml = (o: { from: string; subject: string; body?: string; attach?: { name: string; data: Buffer; type: string }; id: string; auth?: string }) => {
  const b = "XYZ";
  return Buffer.from([
    `From: Google Ads <${o.from}>`, "To: relatorios@empresa.example", `Subject: ${o.subject}`, `Message-ID: <${o.id}>`, "Date: Mon, 07 Dec 2026 10:00:00 +0000",
    ...(o.auth ? [`Authentication-Results: mx.empresa.example; ${o.auth}`] : []),
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${b}"`, "", `--${b}`, "Content-Type: text/html; charset=utf-8", "", o.body || "<p>Seu relatório</p>",
    ...(o.attach ? [`--${b}`, `Content-Type: ${o.attach.type}; name="${o.attach.name}"`, "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${o.attach.name}"`, "", o.attach.data.toString("base64")] : []),
    `--${b}--`, "",
  ].join("\r\n"));
};

test("Caixa de relatórios: importa anexo ZIP do remetente oficial, ignora outros e não reprocessa", async () => {
  const zip = Buffer.from(zipSync({ "Informacoes_do_leilao.csv": strToU8(AUCTION_CSV) }));
  const ok = await mailbox.processMessage(eml({ from: "ads-noreply@google.com", subject: "Relatório agendado: Informações do leilão", id: "m1@google.com", attach: { name: "relatorio.zip", data: zip, type: "application/zip" } }));
  assert.equal(ok.status, "importado");
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM auction_insights WHERE domain='rival-email.example'").n, 1);
  assert.equal((await mailbox.processMessage(eml({ from: "ads-noreply@google.com", subject: "x", id: "m1@google.com" }))).status, "ja_processado");
  const spoof = await mailbox.processMessage(eml({ from: "ads-noreply@google.com.evil.example", subject: "Informações do leilão", id: "m2@x", attach: { name: "a.csv", data: Buffer.from(AUCTION_CSV), type: "text/csv" } }));
  assert.equal(spoof.status, "ignorado_remetente");
  const dkim = await mailbox.processMessage(eml({ from: "ads-noreply@google.com", subject: "Informações do leilão", id: "m3@x", auth: "dkim=fail spf=pass", attach: { name: "a.csv", data: Buffer.from(AUCTION_CSV + "\n"), type: "text/csv" } }));
  assert.equal(dkim.status, "rejeitado_autenticacao");
});

test("Caixa de relatórios: segue link apenas para domínios do Google e recusa página de login", async () => {
  assert.equal(mailbox.allowedDownload("https://ads.google.com/aw/reporting/download?x=1"), true);
  assert.equal(mailbox.allowedDownload("https://storage.googleapis.com/b/report.csv"), true);
  assert.equal(mailbox.allowedDownload("https://google.com.evil.example/download"), false);
  assert.equal(mailbox.allowedDownload("http://ads.google.com/download"), false);
  assert.equal(mailbox.allowedDownload("https://user:pw@ads.google.com/download"), false);
  const fetched: string[] = [];
  const csv2 = AUCTION_CSV.replace("rival-email", "rival-link").replace("1 de dezembro", "2 de dezembro");
  const f = async (url: string) => { fetched.push(url); return new Response(csv2, { status: 200, headers: { "content-disposition": 'attachment; filename="auction_insights.csv"' } }); };
  const body = `<a href="https://evil.example/download">x</a> <a href="https://ads.google.com/aw/reporting/download?id=9&amp;t=1">Baixar</a>`;
  const r = await mailbox.processMessage(eml({ from: "ads-noreply@google.com", subject: "Informações do leilão", id: "m4@google.com", body }), { fetchImpl: f as any });
  assert.equal(r.status, "importado");
  assert.deepEqual(fetched, ["https://ads.google.com/aw/reporting/download?id=9&t=1"]);
  const login = async () => new Response("<!DOCTYPE html><html>Fazer login</html>", { status: 200 });
  const r2 = await mailbox.processMessage(eml({ from: "ads-noreply@google.com", subject: "Informações do leilão", id: "m5@google.com", body: `<a href="https://ads.google.com/aw/reporting/download?id=10">Baixar</a>` }), { fetchImpl: login as any });
  assert.equal(r2.status, "erro");
  assert.match(JSON.stringify(r2.detail), /login/);
});

test("Transparência: interpreta resposta defensivamente, grava evidência e consome a reserva da cota", async () => {
  process.env.SERPAPI_KEY = "k";
  util.setSetting("plan", { freeMode: true });
  util.setSetting("automation", { freeQuota: { serpapi: 250, reservePct: 15, perHour: 50 } });
  const advId = db.insert("advertisers", { name: "Rival", primary_domain: "rival.com.br", category: "concorrente_direto", score: 80 });
  let requested = "";
  const f = async (url: string) => { requested = url; return json({ search_parameters: { api_key: "k" }, ad_creatives: [
    { advertiser_id: "AR1", advertiser: "Rival Ltda", ad_creative_id: "CR1", format: "text", target_domain: "rival.com.br", first_shown: 1730000000, last_shown: 1765000000, total_days_shown: 400, details_link: "https://adstransparency.google.com/advertiser/AR1/creative/CR1?region=BR" },
    { advertiser_id: "AR1", ad_creative_id: "CR2", details_link: "javascript:alert(1)", image: "https://evil.example/x.png" },
  ] }); };
  const r = await tc.fetchTransparency(advId, { fetchImpl: f as any });
  assert.equal(r.creatives, 2);
  assert.match(requested, /engine=google_ads_transparency_center/); assert.match(requested, /region=2076/);
  const rows = tc.transparencyFor(advId);
  assert.equal(rows.find((x: any) => x.creative_id === "CR2").details_link, null);
  assert.equal(rows.find((x: any) => x.creative_id === "CR2").image, null);
  const ev = db.get<any>("SELECT * FROM evidence WHERE id=?", [r.evidenceId]);
  assert.ok(!fs.readFileSync(path.join(tmp, ev.path), "utf8").includes('"api_key"'));
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM api_usage WHERE kind='transparency'").n, 1);
  delete process.env.SERPAPI_KEY;
  util.setSetting("plan", { freeMode: false });
});
