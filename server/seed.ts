/** Gera dados de DEMONSTRAÇÃO (sintéticos, anunciantes fictícios .example) simulando 60 dias de operação.
 * Todos os registros ficam marcados como is_demo/sintéticos e nunca devem ser usados como evidência. */
import "./env.ts";
import { all, get, insert, update, run } from "./db.ts";
import { clock, nowIso, audit, setSetting, getSetting, daysAgo } from "./util.ts";
import { bootstrap } from "./bootstrap.ts";
import { createUser } from "./auth.ts";
import { DEMO_ADVERTISERS } from "./providers/demo.ts";
import { pickLocations } from "./geo.ts";
import { enqueueRun, executeRun } from "./collector.ts";
import { cadenceTick, approveAndSend, setCaseStatus } from "./cases.ts";
import { computeScores } from "./score.ts";
import { detectRelationships } from "./intel.ts";

const DAYS = Number(process.env.SEED_DAYS || 60);
process.env.DELIVERY_MODE = "outbox";

async function main() {
  bootstrap();
  if (get("SELECT 1 FROM serp_runs WHERE is_demo=1 LIMIT 1")) { console.log("Dados de demonstração já existem. Remova data/atalaia.db para recriar."); return; }
  const pw = process.env.DEMO_PASSWORD || "atalaia-demo";
  const users: Record<string, number> = {};
  for (const [name, email, role] of [["Marina Costa (Marketing)", "marketing@atalaia.local", "marketing"], ["Dr. Paulo Reis (Jurídico)", "juridico@atalaia.local", "juridico"], ["Ana Lima (Analista)", "analista@atalaia.local", "analista"]] as const) {
    users[role] = get<any>("SELECT id FROM users WHERE email=?", [email])?.id || createUser(name, email, role, pw);
  }
  const mkt = { id: users.marketing, name: "Marina Costa (Marketing)", role: "marketing" };
  const jur = { id: users.juridico, name: "Dr. Paulo Reis (Jurídico)", role: "juridico" };
  // Jurídico valida os modelos formais (demonstração)
  for (const t of all<any>("SELECT * FROM templates WHERE status='rascunho'")) { update("templates", t.id, { status: "aprovado", approved_by: jur.id, approved_at: nowIso() }); audit(jur, "modelo.validar", "template", t.id, { demo: true }); }

  // Anunciantes fictícios pré-cadastrados com contatos fictícios
  const brand = get<any>("SELECT * FROM brands ORDER BY id LIMIT 1");
  for (const a of DEMO_ADVERTISERS) {
    if (get("SELECT 1 FROM advertisers WHERE primary_domain=?", [a.domain])) continue;
    const id = insert("advertisers", { name: a.name, legal_name: `${a.name} Ltda. (fictícia)`, primary_domain: a.domain, website: `https://${a.domain}`, category: a.category, sector: a.sector, country: "Brasil", is_demo: 1, products_services: a.products.join(", ") });
    insert("advertiser_domains", { domain: a.domain, advertiser_id: id, source: "Demonstração", confidence: 1, validated: 1 });
    insert("advertiser_facts", { advertiser_id: id, field: "razao_social", value: `${a.name} Ltda. (fictícia)`, source: "Dados de demonstração", obtained_at: nowIso(), confidence: 0.9, validation: "validado" });
    insert("advertiser_contacts", { advertiser_id: id, name: "Gerência de Marketing", area: "marketing", email: `marketing@${a.domain}`, source: "Dados de demonstração", obtained_at: nowIso(), confidence: 0.8, validation: "validado" });
    insert("advertiser_contacts", { advertiser_id: id, name: "Departamento Jurídico", area: "juridico", email: `juridico@${a.domain}`, source: "Dados de demonstração", obtained_at: nowIso(), confidence: 0.7, validation: "pendente" });
    if (a.category === "canal_autorizado") {
      insert("partners", { name: a.name, advertiser_id: id, kind: "canal", domains: JSON.stringify([a.domain]), products: JSON.stringify(["Senior ERP", "Senior HCM"]), territories: JSON.stringify(["PR", "SC", "RS"]), restricted_keywords: JSON.stringify(["Preço Senior ERP", "Contratar Senior"]), may_be_above_brand: 0, valid_from: "2025-01-01", valid_to: "2027-12-31", documents: JSON.stringify(["Contrato de canal 2025 (demo).pdf"]), status: "ativo" });
    }
  }
  insert("relationships", { from_type: "agencia", from_id: "Agência Clique Mais", to_type: "anunciante", to_id: "Nimbus Gestão", kind: "agência responsável (indício)", source: "Demonstração", confidence: 0.6 });
  insert("relationships", { from_type: "dominio", from_id: "suporte-senior-erp.example", to_type: "dominio", to_id: "atlassoftware.example", kind: "redirecionamento observado (demo)", source: "Demonstração", confidence: 0.5 });

  // Monitoramento de demonstração ativo (continua gerando dados sintéticos ao vivo)
  const kwAll = all<any>("SELECT * FROM keywords WHERE status='active'");
  const demoMon = insert("monitors", { name: "Demonstração — dados sintéticos", brand_id: brand.id, keyword_ids: JSON.stringify(kwAll.slice(0, 8).map((k) => k.id)), geo: JSON.stringify({ mode: "national", samplePerRun: 12 }), devices: JSON.stringify(["desktop", "mobile"]), frequency_minutes: 60, provider: "demo", status: "active", budget_monthly: 0, capture_screenshot: "ads_only" });

  const start = Date.now();
  const approveSet = new Set(["Nimbus Gestão", "Orbe Sistemas", "Portal Comparador B2B", "Atlas Software House", "Senior Oficial Suporte", "Vértice Cloud"]);
  let total = 0;
  for (let d = DAYS; d >= 0; d--) {
    const day = new Date(Date.now() - d * 86400000);
    for (const localHour of [7, 9, 11, 14, 16, 19]) {
      const at = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), localHour + 3, Math.floor(Math.random() * 50)));
      if (at.getTime() > Date.now()) continue;
      clock.fixed = at;
      const { picked } = pickLocations({ mode: "national", samplePerRun: 9 }, d * 7 + localHour);
      const kws = [...kwAll].sort(() => Math.random() - 0.5).slice(0, 4);
      const ids: number[] = [];
      for (const k of kws) for (const l of picked) for (const dev of ["desktop", "mobile"] as const) {
        const id = enqueueRun({ monitorId: demoMon, keywordId: k.id, term: k.term, brandId: k.brand_id, ibge: l.ibge, device: dev, provider: "demo", slot: at.toISOString().slice(0, 16), scheduledFor: at.toISOString() });
        if (id) ids.push(id);
      }
      for (const id of ids) await executeRun(id, { at });
      total += ids.length;
    }
    // fim do dia: Marketing aprova comunicações pendentes (exceto nos últimos 4 dias, para manter a fila de demonstração)
    clock.fixed = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 21, 30));
    if (clock.fixed.getTime() > Date.now()) clock.fixed = new Date();
    cadenceTick(clock.fixed);
    if (d % 2 === 0) computeScores(); // histórico de score ao longo da simulação
    if (d > 4) {
      const pend = all<any>("SELECT cm.*, adv.name FROM communications cm JOIN advertisers adv ON adv.id=cm.advertiser_id WHERE cm.status IN ('pendente','revalidacao') AND cm.created_at < ?", [new Date(clock.fixed.getTime() - 20 * 3600000).toISOString()]);
      for (const c of pend) {
        if (!approveSet.has(c.name)) continue;
        if (c.kind === "extrajudicial" && ["Orbe Sistemas", "Vértice Cloud"].includes(c.name)) continue; // mantém notificações extrajudiciais na fila
        try { await approveAndSend(c.id, mkt, { force: true, justification: "Simulação de demonstração" }); } catch (e: any) { /* destinatários ou modelo */ }
      }
    }
    // Atlas: acordo após notificação extrajudicial (para demonstrar reincidência/descumprimento)
    if (d === Math.floor(DAYS / 2)) {
      const atlas = get<any>("SELECT * FROM advertisers WHERE name='Atlas Software House'");
      const c = atlas && get<any>("SELECT * FROM cases WHERE advertiser_id=? AND status NOT IN ('resolvido','arquivado') ORDER BY id DESC LIMIT 1", [atlas.id]);
      if (c) {
        const ag = insert("agreements", { advertiser_id: atlas.id, case_id: c.id, signed_at: nowIso(), responsible: JSON.stringify(["Diretor Comercial — Atlas (fictício)", "Marina Costa"]), keywords: JSON.stringify(["Senior WMS", "Senior ERP"]), commitments: "Negativar termos da marca Senior em todas as campanhas.", deadline: new Date(clock.fixed.getTime() + 5 * 86400000).toISOString().slice(0, 10), territories: JSON.stringify([]), status: "ativo", negotiation_log: JSON.stringify([{ at: nowIso(), event: "acordo_registrado", user: mkt.name }]) });
        update("cases", c.id, { agreement_id: ag });
        setCaseStatus(c.id, "resolvido", mkt, "Acordo de negativação firmado (demonstração)");
      }
    }
    if (d % 10 === 0) console.log(`  dia -${d}: ${total} consultas simuladas (${((Date.now() - start) / 1000).toFixed(0)}s)`);
  }
  clock.fixed = null;

  // Métricas oficiais sintéticas (Google Ads) correlacionadas com a pressão observada — rotuladas como 'demo'
  const daily = all<any>(`SELECT substr(r.finished_at,1,10) d, COUNT(*) n, (SELECT COUNT(*) FROM ads a WHERE a.is_own=0 AND a.partner_status NOT IN ('autorizado','irrelevante') AND substr(a.observed_at,1,10)=substr(r.finished_at,1,10)) occ,
      (SELECT SUM(above_brand) FROM ads a WHERE a.is_own=0 AND substr(a.observed_at,1,10)=substr(r.finished_at,1,10)) above FROM serp_runs r WHERE r.status='done' GROUP BY d`);
  for (const x of daily) {
    const p = x.occ / x.n, ab = (x.above || 0) / x.n;
    const weekday = new Date(x.d + "T12:00:00Z").getUTCDay();
    const imp = Math.round((weekday === 0 || weekday === 6 ? 4200 : 9800) * (0.9 + Math.random() * 0.2));
    const ctr = Math.max(0.04, 0.16 - 0.06 * ab - Math.random() * 0.01);
    const clicks = Math.round(imp * ctr);
    const cpc = 4.8 + 3.2 * p + (Math.random() - 0.5) * 0.6;
    run("INSERT OR REPLACE INTO media_metrics (source,date,keyword,uf,device,impressions,clicks,cost,conversions,impression_share,top_impression_share,imported_at) VALUES ('demo',?, '*','*','*',?,?,?,?,?,?,?)",
      [x.d, imp, clicks, +(clicks * cpc).toFixed(2), +(clicks * 0.055).toFixed(1), +(0.82 - 0.15 * p).toFixed(3), +(0.7 - 0.2 * ab).toFixed(3), nowIso()]);
  }
  const { seedFree, seedAutomationDemo } = await import("./seed-free.ts");
  const nFree = await seedFree();
  seedAutomationDemo();
  console.log(`  modo sem custo: ${nFree} capturas assistidas de demonstração + leilão fictício`);
  computeScores();
  run("UPDATE alerts SET read_at=? WHERE created_at < ?", [nowIso(), daysAgo(3)]); // histórico antigo já lido
  run("UPDATE monitors SET last_run_at=? WHERE status='active'", [nowIso()]);
  detectRelationships();
  setSetting("finance", { ...getSetting("finance") });
  console.log(`\nDemonstração pronta: ${total} consultas sintéticas em ${((Date.now() - start) / 1000).toFixed(0)}s.`);
  console.log(`Usuários de demonstração (senha "${pw}"): marketing@atalaia.local · juridico@atalaia.local · analista@atalaia.local`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
