// Busca booleana de contatos: buscas montadas, padrão de e-mail, cota, evidência e bloqueio de e-mail sugerido no envio.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atalaia-cf-"));
process.env.DATA_DIR = tmp;
fs.symlinkSync(path.resolve("data/geo"), path.join(tmp, "geo"));
process.env.DB_PATH = path.join(tmp, "test.db");
process.env.DELIVERY_MODE = "outbox";
process.env.ADMIN_PASSWORD = "test-admin";
delete process.env.TSA_URL;
delete process.env.SERPAPI_KEY;

const db = await import("../db.ts");
const util = await import("../util.ts");
const { bootstrap } = await import("../bootstrap.ts");
const cf = await import("../contactfinder.ts");

let admin: any, advId: number;
before(() => {
  bootstrap();
  admin = db.get<any>("SELECT * FROM users WHERE role='admin'");
  advId = db.insert("advertisers", { name: "Rival Sistemas", primary_domain: "rival.com.br", category: "concorrente_direto" });
});
const mxOk = async () => [{ exchange: "mx.rival.com.br", priority: 10 }];

test("Strings booleanas: Google (site:linkedin.com/in, @dominio) e LinkedIn com link manual", () => {
  const b = cf.booleanQueries({ name: "João da Silva", company: "Rival Sistemas", domain: "www.rival.com.br" });
  assert.equal(b.google[0].query, 'site:linkedin.com/in "João da Silva" ("Rival Sistemas" OR "rival.com.br")');
  assert.ok(b.google.some((g) => g.query.includes('"@rival.com.br"')));
  assert.match(b.google[0].url, /^https:\/\/www\.google\.com\/search\?q=/);
  assert.equal(b.linkedin.query, '"João da Silva" AND "Rival Sistemas"');
  assert.match(b.linkedin.url, /^https:\/\/www\.linkedin\.com\/search\/results\/people\/\?keywords=/);
  const byRole = cf.booleanQueries({ company: "Rival", domain: "rival.com.br", role: "marketing, jurídico" });
  assert.equal(byRole.google[0].query, 'site:linkedin.com/in "Rival" ("marketing" OR "jurídico")');
});

test("Nome → partes sem acento nem partículas; padrão detectado a partir de e-mails conhecidos", () => {
  assert.equal(cf.cleanCompany("Nimbus Gestão Ltda. (fictícia)"), "Nimbus Gestão");
  assert.equal(cf.cleanCompany("Rival Sistemas S.A."), "Rival Sistemas");
  assert.deepEqual(cf.nameParts("José da Conceição Ávila"), { first: "jose", last: "avila", middle: ["conceicao"] });
  const pat = cf.detectPattern([{ email: "maria.souza@rival.com.br", name: "Maria Souza" }, { email: "contato@rival.com.br" }, { email: "pedro.lima@rival.com.br" }], ["Pedro Lima"]);
  assert.equal(pat!.id, "first.last"); assert.equal(pat!.count, 2);
  const c = cf.emailCandidates("João da Silva", "rival.com.br", { pattern: pat });
  assert.equal(c[0].email, "joao.silva@rival.com.br");
  assert.ok(c[0].confidence > c[1].confidence && c[0].confidence <= 0.75);
  const noEvidence = cf.emailCandidates("João Silva", "rival.com.br");
  assert.ok(noEvidence.every((x) => x.confidence < 0.5), "sem evidência a confiança é baixa");
});

test("Sem executar busca: não consome cota nem chama a rede; verifica MX", async () => {
  let called = 0;
  const r = await cf.findContact(admin, advId, { name: "João Silva" }, { fetchImpl: (async () => { called++; }) as any, resolver: mxOk });
  assert.equal(called, 0);
  assert.equal(r.mx.status, "aceita_email");
  assert.equal(r.candidates[0].email, "joao.silva@rival.com.br");
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM api_usage").n, 0);
  const bad = await cf.findContact(admin, advId, { name: "x", domain: "nao-existe.example" }, { resolver: async () => { const e: any = new Error("x"); e.code = "ENOTFOUND"; throw e; } });
  assert.equal(bad.mx.status, "sem_mx");
});

test("Busca via SerpApi: lê só título/trecho, extrai perfis e e-mails públicos, grava evidência e respeita a cota", async () => {
  process.env.SERPAPI_KEY = "k";
  util.setSetting("plan", { freeMode: true });
  util.setSetting("automation", { freeQuota: { serpapi: 250, reservePct: 15, perHour: 50 } });
  const urls: string[] = [];
  const f = async (url: string) => { urls.push(url); return new Response(JSON.stringify({ search_parameters: { api_key: "k" }, organic_results: [
    { link: "https://br.linkedin.com/in/joao-silva-123?trk=x", title: "João Silva - Gerente de Marketing - Rival Sistemas | LinkedIn", snippet: "Gerente de Marketing na Rival Sistemas" },
    { link: "https://rival-parceiro.example/evento", title: "Palestrantes", snippet: "Contato: ana.costa@rival.com.br ou contato@rival.com.br. Outro: x@outro.com" },
  ] }), { status: 200 }); };
  const r = await cf.findContact(admin, advId, { name: "João Silva", runSearch: true }, { fetchImpl: f as any, resolver: mxOk });
  assert.equal(urls.length, r.queries.google.length);
  assert.ok(urls.every((u) => u.startsWith("https://serpapi.com/search.json?") && u.includes("engine=google")));
  assert.equal(r.people[0].url, "https://br.linkedin.com/in/joao-silva-123");
  assert.equal(r.people[0].headline, "Gerente de Marketing – Rival Sistemas");
  assert.deepEqual(r.publicEmails.map((e: any) => e.email).sort(), ["ana.costa@rival.com.br", "contato@rival.com.br"]);
  assert.deepEqual(r.roleEmails.map((e: any) => e.email), ["contato@rival.com.br"]);
  assert.equal(db.get<any>("SELECT COUNT(*) n FROM api_usage WHERE kind='enrichment'").n, urls.length);
  const ev = db.get<any>("SELECT * FROM evidence WHERE id=?", [r.searches[0].evidenceId]);
  assert.ok(!fs.readFileSync(path.join(tmp, ev.path), "utf8").includes('"api_key"'));
  // cota esgotada → bloqueia antes de chamar
  util.setSetting("automation", { freeQuota: { serpapi: 1, reservePct: 100, perHour: 50 } });
  await assert.rejects(cf.findContact(admin, advId, { name: "João Silva", runSearch: true }, { fetchImpl: f as any, resolver: mxOk }), /Cota gratuita/);
  delete process.env.SERPAPI_KEY;
  util.setSetting("plan", { freeMode: false });
});

test("E-mail sugerido nunca vira destinatário sem validação humana", async () => {
  const { id } = cf.saveSuggestedContact(admin, advId, { name: "João Silva", area: "marketing", email: "Joao.Silva@rival.com.br", confidence: 0.99, basis: "padrão nome.sobrenome" });
  const c = db.get<any>("SELECT * FROM advertiser_contacts WHERE id=?", [id]);
  assert.equal(c.validation, "sugerido"); assert.equal(c.email, "joao.silva@rival.com.br"); assert.ok(c.confidence <= 0.85);
  assert.match(c.source, /Busca booleana/);
  assert.throws(() => cf.saveSuggestedContact(admin, advId, { email: "joao.silva@rival.com.br" }), /já está cadastrado/);
  // a seleção automática de destinatários ignora sugeridos
  const picked = db.all<any>("SELECT email FROM advertiser_contacts WHERE advertiser_id=? AND invalid=0 AND email IS NOT NULL AND validation!='sugerido' AND area IN ('marketing','juridico')", [advId]);
  assert.equal(picked.length, 0);
  assert.ok(db.get("SELECT 1 FROM audit_log WHERE action='contato.sugerido'"));
});
