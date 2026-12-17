// Testes de regras críticas — banco temporário isolado (não toca em ./data).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atalaia-test-"));
process.env.DATA_DIR = tmp;
fs.symlinkSync(path.resolve("data/geo"), path.join(tmp, "geo"));
process.env.DB_PATH = path.join(tmp, "test.db");
process.env.DELIVERY_MODE = "outbox";
process.env.DISABLE_SCHEDULER = "1";
process.env.ADMIN_PASSWORD = "test-admin";
delete process.env.TSA_URL;

const db = await import("../db.ts");
const util = await import("../util.ts");
const { bootstrap } = await import("../bootstrap.ts");
const score = await import("../score.ts");
const classify = await import("../classify.ts");
const cases = await import("../cases.ts");
const evidence = await import("../evidence.ts");
const { sizing } = await import("../sizing.ts");

let admin: any, marketing: any;
before(() => {
  bootstrap();
  admin = db.get<any>("SELECT * FROM users WHERE role='admin'");
  marketing = { id: 999, name: "Marketing Teste", role: "marketing" };
});

test("levelFor respeita as faixas configuradas", () => {
  const levels = (util.getSetting("score").levels as { min: number; label: string }[]).sort((a, b) => b.min - a.min);
  for (const l of levels) assert.equal(score.levelFor(l.min), l.label);
  assert.equal(score.levelFor(100), levels[0].label);
  assert.equal(score.levelFor(0), levels[levels.length - 1].label);
});

test("classifyPartner: sem cadastro, território, termo restrito, vigência e autorizado", () => {
  const advId = db.insert("advertisers", { name: "Canal Teste", primary_domain: "canal-teste.example", category: "parceiro" });
  db.insert("partners", { name: "Canal Teste", advertiser_id: advId, domains: JSON.stringify(["canal-teste.example"]), territories: JSON.stringify(["SC", "PR"]),
    restricted_keywords: JSON.stringify(["senior oficial"]), products: JSON.stringify([]), valid_from: "2026-01-01", valid_to: "2026-12-31", may_be_above_brand: 1 });
  const base = { domain: "canal-teste.example", advertiserId: advId, term: "Senior ERP", uf: "SC", aboveBrand: false, position: 2, date: "2026-06-01T12:00:00Z" };
  assert.equal(classify.classifyPartner({ ...base, domain: "desconhecido.example", advertiserId: null }).status, "sem_autorizacao");
  assert.equal(classify.classifyPartner(base).status, "autorizado");
  assert.equal(classify.classifyPartner({ ...base, uf: "SP" }).status, "fora_territorio");
  assert.equal(classify.classifyPartner({ ...base, term: "Senior Oficial suporte" }).status, "termo_restrito");
  assert.equal(classify.classifyPartner({ ...base, date: "2027-02-01T00:00:00Z" }).status, "autorizacao_expirada");
  assert.equal(classify.classifyPartner({ ...base, advertiserCategory: "anunciante_irrelevante" }).status, "irrelevante");
});

function newCaseWithComm(kind: "amigavel" | "extrajudicial") {
  const n = Math.random().toString(36).slice(2, 8);
  const advId = db.insert("advertisers", { name: "Concorrente " + n, primary_domain: `conc-${n}.example`, category: "concorrente_direto" });
  db.insert("advertiser_contacts", { advertiser_id: advId, area: "marketing", email: `mkt@conc-${n}.example`, confidence: 0.9, validation: "validado" });
  const adId = db.insert("ads", { advertiser_id: advId, domain: `conc-${n}.example`, title: "Alternativa ao Senior", description: "Migre já", position: 1,
    observed_at: util.nowIso(), term: "Senior ERP", uf: "SC", ibge: 4209102, device: "desktop" });
  const caseId = cases.onOccurrence(advId, adId)!;
  const commId = kind === "amigavel" ? db.get<any>("SELECT id FROM communications WHERE case_id=?", [caseId]).id : cases.createCommunication(caseId, kind, admin);
  return { caseId, commId };
}

test("comunicação: aprovação humana libera envio (simulado sem SMTP) e fica vinculada ao hash", async () => {
  const { commId } = newCaseWithComm("amigavel");
  const c0 = db.get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  assert.equal(c0.status, "pendente", "nada é enviado sem aprovação");
  const r: any = await cases.approveAndSend(commId, marketing);
  assert.equal(r.simulated, true);
  const c1 = db.get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  assert.equal(c1.approved_hash, c1.content_hash);
  assert.equal(c1.status, "simulado");
});

test("comunicação: edição invalida aprovação anterior", () => {
  const { commId } = newCaseWithComm("amigavel");
  db.update("communications", commId, { approved_hash: "x", approved_by: 1, approved_at: util.nowIso() });
  const before = db.get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  cases.editCommunication(commId, marketing, { subject: before.subject + " (rev.)" });
  const after = db.get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  assert.equal(after.approved_hash, null);
  assert.notEqual(after.content_hash, before.content_hash);
  assert.equal(after.status, "pendente");
});

test("comunicação extrajudicial: modelo não validado bloqueia; alteração de trecho jurídico exige Jurídico", async () => {
  const { commId } = newCaseWithComm("extrajudicial");
  const c = db.get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  assert.equal(c.status, "bloqueado_modelo", "modelo jurídico nasce como rascunho");
  await assert.rejects(() => cases.approveAndSend(commId, admin), /Modelo não validado|bloqueado_modelo/);
  // valida o modelo e prepara nova comunicação
  db.run("UPDATE templates SET status='aprovado' WHERE kind='extrajudicial'");
  db.update("communications", commId, { status: "arquivado" });
  const { commId: id2 } = newCaseWithComm("extrajudicial");
  const c2 = db.get<any>("SELECT * FROM communications WHERE id=?", [id2]);
  assert.equal(c2.status, "pendente");
  assert.ok(cases.legalBlocks(c2.body).length > 0, "modelo possui trechos jurídicos protegidos");
  const tampered = c2.body.replace("[[/JURIDICO]]", " ALTERADO [[/JURIDICO]]");
  const res = cases.editCommunication(id2, marketing, { body: tampered });
  assert.equal(res.legalChanged, true);
  assert.equal(res.status, "revisao_juridica");
  await assert.rejects(() => cases.approveAndSend(id2, marketing), /Jurídico/);
});

test("evidência: SHA-256, cadeia e detecção de adulteração", () => {
  const a = evidence.storeEvidence({ kind: "raw_json", data: JSON.stringify({ ok: 1 }), mime: "application/json", status: "completa" });
  const b = evidence.storeEvidence({ kind: "raw_json", data: JSON.stringify({ ok: 2 }), mime: "application/json", status: "completa" });
  assert.equal(evidence.verifyEvidence(a.id)!.ok, true);
  assert.equal(evidence.verifyEvidence(b.id)!.ok, true);
  const ev = db.get<any>("SELECT * FROM evidence WHERE id=?", [b.id]);
  assert.throws(() => fs.writeFileSync(evidence.evidencePath(ev), "x", { flag: "wx" }), "armazenamento write-once");
  const p = evidence.evidencePath(ev);
  fs.chmodSync(p, 0o644); fs.writeFileSync(p, JSON.stringify({ ok: 3 }));
  const v = evidence.verifyEvidence(b.id)!;
  assert.equal(v.ok, false); assert.equal(v.fileOk, false);
  db.run("UPDATE evidence SET sha256=? WHERE id=?", [v.actual, a.id]);
  assert.equal(evidence.verifyEvidence(a.id)!.chainOk, false, "trocar o hash registrado quebra a cadeia");
});

test("dimensionamento: 5.571 municípios × 10 termos × 2 dispositivos × 24/dia ≈ 80 mi/mês", () => {
  const s = sizing({ keywords: 10, locations: 5571, devices: 2, runsPerDay: 24, provider: "dataforseo" });
  assert.equal(s.queriesPerDay, 5571 * 10 * 2 * 24);
  assert.equal(s.queriesPerMonth, 5571 * 10 * 2 * 24 * 30);
  assert.ok(s.queriesPerMonth > 80e6 && s.queriesPerMonth < 81e6);
  assert.ok(s.costBRL.totalMonthly > 0);
});

test("auditoria: cadeia íntegra e adulteração detectada", () => {
  util.audit(admin, "teste.a", "x", 1, { v: 1 });
  util.audit(admin, "teste.b", "x", 2, { v: 2 });
  assert.equal(util.verifyAuditChain().ok, true);
  const row = db.get<any>("SELECT id FROM audit_log WHERE action='teste.a'");
  db.run("UPDATE audit_log SET details=? WHERE id=?", [JSON.stringify({ v: 999 }), row.id]);
  const r = util.verifyAuditChain();
  assert.equal(r.ok, false); assert.equal(r.brokenAt, row.id);
});
