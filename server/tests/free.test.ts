// Modo sem integrações pagas: coleta assistida, Auction Insights e bloqueios.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atalaia-free-"));
process.env.DATA_DIR = tmp;
fs.symlinkSync(path.resolve("data/geo"), path.join(tmp, "geo"));
process.env.DB_PATH = path.join(tmp, "test.db");
process.env.DELIVERY_MODE = "outbox";
process.env.ADMIN_PASSWORD = "test-admin";
delete process.env.TSA_URL;

const db = await import("../db.ts");
const util = await import("../util.ts");
const { bootstrap } = await import("../bootstrap.ts");
const cap = await import("../capture.ts");
const auction = await import("../auction.ts");
const { executeRun, enqueueRun } = await import("../collector.ts");
const { aiAvailable } = await import("../ai.ts");
const { shutdownBrowser } = await import("../evidence.ts");
after(async () => { await shutdownBrowser(); });

let admin: any;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const png = Buffer.concat([PNG, Buffer.alloc(200)]); // > 100 bytes
before(() => { bootstrap(); admin = db.get<any>("SELECT * FROM users WHERE role='admin'"); });

test("extrator reconhece anúncios, bloco, domínio, orgânicos e localização do rodapé", async () => {
  let r: any;
  try { r = await cap.extractFromHtml(fs.readFileSync("server/tests/fixtures/serp-sample.html", "utf8")); }
  catch (e: any) { if (/indisponível/.test(e.message)) return; throw e; } // sem Chromium no ambiente
  assert.equal(r.term, "senior erp");
  assert.equal(r.ads.length, 3);
  assert.equal(r.ads[0].domain, "nimbus-gestao.example");
  assert.equal(r.ads[1].domain, "senior.com.br");
  assert.equal(r.ads[2].block, "bottom");
  assert.match(r.ads[0].description, /50% de desconto/);
  assert.deepEqual(r.organic.map((o: any) => o.domain), ["senior.com.br", "pt.wikipedia.org"]);
  assert.match(r.googleLocation, /Florianópolis/);
  assert.equal(r.captcha, false);
});

test("token pessoal: criado, autentica, revogado deixa de autenticar", () => {
  const t = cap.createToken(admin, "Teste", 4205407);
  const u = cap.userFromToken("Bearer " + t.token);
  assert.equal(u?.id, admin.id); assert.equal(u?.tokenIbge, 4205407);
  assert.equal(db.get<any>("SELECT token_hash FROM api_tokens WHERE id=?", [t.id]).token_hash, util.sha256(t.token), "só o hash é guardado");
  cap.revokeToken(admin, t.id);
  assert.equal(cap.userFromToken("Bearer " + t.token), null);
});

test("captura assistida gera consulta, anúncios, evidência original e caso", async () => {
  const b64 = "data:image/png;base64," + png.toString("base64");
  const res: any = await cap.submitCapture(admin, {
    source: "extensao", term: "Senior ERP", ibge: 4205407, device: "desktop", sponsoredLabel: true, googleLocation: "Florianópolis, SC - Com base no seu endereço IP",
    screenshot: { base64: b64, sha256: crypto.createHash("sha256").update(png).digest("hex") },
    ads: [{ position: 1, block: "top", title: "Alternativa ao Senior — migre já", description: "50% de desconto", displayUrl: "www.concorrente-x.example › erp", domain: "concorrente-x.example" },
          { position: 2, block: "top", title: "Senior ERP", description: "", displayUrl: "senior.com.br", domain: "senior.com.br" }],
    organic: [{ position: 1, domain: "senior.com.br" }],
  });
  assert.equal(res.status, "done"); assert.equal(res.competitorAds, 1); assert.equal(res.review, "ok");
  const run = db.get<any>("SELECT * FROM serp_runs WHERE id=?", [res.runId]);
  assert.equal(run.provider, "assistida"); assert.equal(run.cost, 0); assert.equal(run.collector_user_id, admin.id);
  assert.match(run.observed_location, /Florianópolis/);
  const shot = db.get<any>("SELECT * FROM evidence WHERE run_id=? AND kind='screenshot_page'", [res.runId]);
  assert.equal(shot.sha256, util.sha256(png)); assert.equal(shot.status, "completa");
  const ad = db.get<any>("SELECT * FROM ads WHERE run_id=? AND is_own=0", [res.runId]);
  assert.ok(ad.advertiser_id); assert.equal(ad.explicit_brand_use, 1);
  assert.ok(db.get("SELECT 1 FROM cases WHERE advertiser_id=?", [ad.advertiser_id]), "ocorrência abre caso (comunicação continua exigindo aprovação)");
});

test("captura recusada com CAPTCHA, hash divergente ou sem imagem", async () => {
  const b64 = png.toString("base64");
  await assert.rejects(() => cap.submitCapture(admin, { term: "x", ibge: 4205407, captcha: true, screenshot: { base64: b64 } }), /CAPTCHA/);
  await assert.rejects(() => cap.submitCapture(admin, { term: "x", ibge: 4205407, screenshot: { base64: b64, sha256: "0".repeat(64) } }), /SHA-256/);
  await assert.rejects(() => cap.submitCapture(admin, { term: "x", ibge: 4205407 }), /obrigatória/);
});

test("anúncio não reconhecido fica para anotação; anotação reprocessa preservando a imagem", async () => {
  const res: any = await cap.submitCapture(admin, { source: "upload", term: "Senior HCM", ibge: 3550308, device: "mobile", sponsoredLabel: true, screenshot: { base64: png.toString("base64") }, ads: [] });
  assert.equal(res.review, "anotar");
  const ann = await cap.annotateRun({ ...admin }, res.runId, [{ domain: "outro-y.example", title: "Senior HCM? Conheça o Y", block: "top", position: 1 }]);
  assert.equal(ann.status, "done");
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM evidence WHERE run_id=? AND kind='screenshot_page'", [res.runId]).n, 1);
  assert.equal(db.get<any>("SELECT review_status FROM serp_runs WHERE id=?", [res.runId]).review_status, "anotado");
});

test("Auction Insights: CSV pt-BR com cabeçalho de período, '< 10%' e linha 'Você'", () => {
  const csv = [
    "Relatório de informações do leilão", "1 de novembro de 2026 - 30 de novembro de 2026",
    "Domínio do URL de visualização,Parcela de impressões,Taxa de sobreposição,Taxa de posição acima,Taxa de topo da página,Taxa da parte superior absoluta da página,Parcela de superação",
    "Você,\"62,10%\",--,--,\"81,00%\",\"55,20%\",--",
    "concorrente-x.example,\"18,40%\",\"27,30%\",\"41,00%\",\"70,10%\",\"22,00%\",\"9,80%\"",
    "nimbus.example,< 10%,\"12,00%\",\"30,50%\",\"60,00%\",\"10,00%\",\"5,00%\"",
  ].join("\n");
  const r = auction.importAuctionInsights(admin, { text: csv, filename: "leilao.csv" });
  assert.equal(r.periodStart, "2026-11-01"); assert.equal(r.periodEnd, "2026-11-30"); assert.equal(r.rows, 3);
  const s = auction.auctionSummary();
  const own = s.competitors.find((c: any) => c.isOwn)!; assert.equal(own.impressionShare, 0.621);
  const x = s.competitors.find((c: any) => c.domain === "concorrente-x.example")!;
  assert.equal(x.overlapRate, 0.273); assert.ok(x.advertiserId, "vinculado ao anunciante observado na SERP");
  const n = s.competitors.find((c: any) => c.domain === "nimbus.example")!; assert.equal(n.impressionShare, null); assert.equal(n.belowThreshold, true);
  assert.throws(() => auction.importAuctionInsights(admin, { text: csv }), /já foi importado/);
  // UTF-16LE com tabulação (formato "CSV para Excel")
  const tsv = "Display URL domain\tImpr. share\tOverlap rate\nYou\t55.00%\t--\nabc.example\t11.00%\t20.00%\n";
  const r2 = auction.importAuctionInsights(admin, { base64: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, "utf16le")]).toString("base64"), periodStart: "2026-12-01", periodEnd: "2026-12-07" });
  assert.equal(r2.rows, 2);
});

test("modo sem custo bloqueia fornecedor pago, IA por API; coleta assistida segue", async () => {
  util.setSetting("plan", { freeMode: true });
  process.env.ANTHROPIC_API_KEY = "teste";
  assert.equal(aiAvailable(), false);
  delete process.env.ANTHROPIC_API_KEY;
  const id = enqueueRun({ term: "Senior", ibge: 4205407, device: "desktop", provider: "dataforseo", manual: true, suffix: "#t" })!;
  const out: any = await executeRun(id);
  assert.equal(out.status, "failed"); assert.match(out.error, /Modo sem integrações pagas/);
  const cap2: any = await cap.submitCapture(admin, { term: "Senior", ibge: 4205407, screenshot: { base64: png.toString("base64") }, ads: [] });
  assert.equal(cap2.status, "done");
  const c = cap.assistedCapacity({ collaborators: 20, capturesPerDay: 20 });
  assert.equal(c.capturesPerMonth, 20 * 20 * 21); assert.equal(c.providerCostBRL, 0);
  util.setSetting("plan", { freeMode: false });
});
