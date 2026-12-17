/** Dados de DEMONSTRAÇÃO do modo sem custo: capturas assistidas sintéticas e relatórios de leilão fictícios.
 * Uso isolado: `npx tsx server/seed-free.ts` (sobre um banco já semeado). */
import { get, all, update, run, tx } from "./db.ts";
import { now, sha256, uid, round } from "./util.ts";
import { enqueueRun, executeRun } from "./collector.ts";
import { renderHtml } from "./evidence.ts";
import { importAuctionInsights } from "./auction.ts";
import type { ObservedAd } from "./providers/types.ts";

const CITIES = [4205407, 4106902, 3550308, 4314902, 4209102, 4202404];
const ADS: Record<string, [string, string, string]> = {
  "nimbusgestao.example": ["Nimbus Gestão", "ERP Nimbus — Alternativa ao Senior | Migre em 30 dias", "Troque de ERP com 40% de desconto no 1º ano. Agende uma demonstração."],
  "orbesistemas.example": ["Orbe Sistemas", "Orbe ERP na Nuvem — Compare com o Senior", "Mais rápido, sem servidor. Teste grátis por 30 dias."],
  "comparadorb2b.example": ["Portal Comparador B2B", "Senior ERP vs concorrentes — Comparativo 2026", "Preços, avaliações e alternativas. Veja o ranking completo."],
  "suporte-senior-erp.example": ["Senior Oficial Suporte", "Suporte Senior ERP — Atendimento Oficial", "Central de atendimento para sistemas Senior. Ligue agora."],
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function page(term: string, ads: ObservedAd[], city: string) {
  const ad = (a: ObservedAd) => `<div style="margin:0 0 22px"><div style="font-size:12px;color:#202124"><b>Patrocinado</b></div><div style="font-size:14px;color:#202124">${esc(a.displayUrl)}</div>
    <div style="font-size:20px;color:#1a0dab;margin:2px 0">${esc(a.title)}</div><div style="font-size:14px;color:#4d5156">${esc(a.description)}</div></div>`;
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;margin:0;padding:0 0 40px 170px;width:1100px">
  <div style="position:fixed;top:0;left:0;right:0;background:#b42318;color:#fff;font:bold 15px Arial;padding:6px 12px;z-index:9">DEMONSTRAÇÃO — captura sintética gerada pela plataforma (não é página real do Google)</div>
  <div style="padding:54px 0 16px"><div style="border:1px solid #dfe1e5;border-radius:24px;width:640px;padding:10px 18px;font-size:16px">${esc(term)}</div></div>
  ${ads.filter((a) => a.block === "top").map(ad).join("")}
  <div style="margin:0 0 22px"><div style="font-size:14px">senior.com.br</div><div style="font-size:20px;color:#1a0dab">Senior Sistemas — Software de gestão</div></div>
  ${ads.filter((a) => a.block === "bottom").map(ad).join("")}
  <div style="color:#70757a;font-size:14px;margin-top:30px">${esc(city)} - Com base no seu endereço IP</div></body></html>`;
}

export async function seedFree() {
  const users = all<any>("SELECT id, name FROM users WHERE email IN ('marketing@atalaia.local','analista@atalaia.local') OR role='admin'");
  const kws = all<any>("SELECT id, term, brand_id FROM keywords WHERE status='active' ORDER BY weight DESC LIMIT 6");
  if (!users.length || !kws.length) return 0;
  let n = 0;
  for (let i = 0; i < 28; i++) {
    const ibge = CITIES[i % CITIES.length];
    const mun = get<any>("SELECT * FROM municipalities WHERE ibge=?", [ibge]);
    const kw = kws[i % kws.length];
    const user = users[i % users.length];
    const at = new Date(now().getTime() - (i * 8.5 + 1) * 3600000);
    const doms = Object.keys(ADS).filter((_, j) => (i + j) % 3 !== 0).slice(0, 1 + (i % 3));
    const ads: ObservedAd[] = doms.map((d, j) => ({ position: j + 1, block: j < 2 ? "top" : "bottom", domain: d, displayUrl: `www.${d} › ${kw.term.toLowerCase().split(" ").pop()}`, title: ADS[d][1], description: ADS[d][2], advertiserName: ADS[d][0], targetUrl: null, rect: null }));
    const annotate = i % 9 === 4; // simula página com anúncio não reconhecido, anotada depois
    const html = page(kw.term, ads, `${mun.name}, ${mun.uf}`);
    const png = await renderHtml(html, "desktop");
    if (!png) { console.log("  (Chromium indisponível: capturas assistidas de demonstração não geradas)"); break; }
    const reqId = uid("CA-");
    const runId = enqueueRun({ keywordId: kw.id, term: kw.term, brandId: kw.brand_id, ibge, device: i % 5 === 0 ? "mobile" : "desktop", provider: "assistida", manual: true, suffix: `#${reqId}`, scheduledFor: at.toISOString() });
    if (!runId) continue;
    run("UPDATE serp_runs SET collector_user_id=?, source=?, is_demo=1 WHERE id=?", [user.id, i % 4 === 0 ? "upload" : "extensao", runId]);
    await executeRun(runId, { at, result: {
      provider: "assistida", requestId: reqId, observedLocation: `Rodapé do Google: ${mun.name}, ${mun.uf} - Com base no seu endereço IP`, ads, organicDomains: [{ position: 1, domain: "senior.com.br" }],
      rawJson: { tipo: "coleta_assistida", demonstracao: true, colaborador: { id: user.id, nome: user.name }, observacao: "Captura SINTÉTICA de demonstração." }, rawHtml: html, cost: 0, synthetic: true,
      screenshot: { data: png, mime: "image/png", original: false, note: "Captura sintética de demonstração (marca d'água). Não é página real do Google." },
    } });
    update("serp_runs", runId, { review_status: annotate ? "anotado" : ads.length ? "ok" : "sem_anuncios" });
    n++;
  }
  // Leilão — dois períodos fictícios
  const admin = get<any>("SELECT * FROM users WHERE role='admin' LIMIT 1");
  const csv = (title: string, rows: [string, string, string, string, string, string][]) => [
    "Relatório de informações do leilão (DEMONSTRAÇÃO — dados fictícios)", title,
    "Domínio do URL de visualização;Parcela de impressões;Taxa de sobreposição;Taxa de posição acima;Taxa de topo da página;Parcela de superação",
    ...rows.map((r) => r.join(";")),
  ].join("\n");
  const periods: [string, number][] = [["1 de outubro de 2026 - 31 de outubro de 2026", 0.8], ["1 de novembro de 2026 - 30 de novembro de 2026", 1]];
  for (const [title, f] of periods) {
    const p = (x: number) => `${(x * 100).toFixed(2).replace(".", ",")}%`;
    try {
      importAuctionInsights(admin, { text: csv(title, [
        ["Você", p(0.71 - 0.06 * f), "--", "--", p(0.86), "--"],
        ["nimbusgestao.example", p(0.24 * f), p(0.31 * f), p(0.38), p(0.74), p(0.12)],
        ["orbesistemas.example", p(0.17 * f), p(0.22 * f), p(0.29), p(0.66), p(0.09)],
        ["comparadorb2b.example", p(0.12), p(0.15), p(0.21), p(0.52), p(0.06)],
        ["verticecloud.example", "< 10%", p(0.08 * f), p(0.18), p(0.44), p(0.04)],
        ["concorrente-nao-observado.example", "< 10%", p(0.05), p(0.11), p(0.40), p(0.03)],
      ]), filename: `leilao-demo-${sha256(title).slice(0, 6)}.csv`, scope: "Demonstração — campanha de marca (fictício)" });
    } catch { /* já importado */ }
  }
  return n;
}

/** Dados FICTÍCIOS (is_demo=1) para as fontes automáticas: métricas oficiais simuladas do Google Ads e criativos do Centro de Transparência. */
export function seedAutomationDemo(days = 30) {
  if (get("SELECT 1 FROM gads_daily WHERE is_demo=1 LIMIT 1")) return 0;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const end = new Date(); end.setUTCDate(end.getUTCDate() - 1);
  const cities = all<any>("SELECT ibge, name, uf FROM municipalities WHERE capital=1 ORDER BY priority DESC, name LIMIT 12");
  const terms = all<any>("SELECT term FROM keywords WHERE status='active' ORDER BY weight DESC LIMIT 8").map((k) => k.term);
  const at = new Date().toISOString();
  const HOUR_W = [0.2, 0.1, 0.05, 0.05, 0.05, 0.1, 0.3, 0.7, 1.2, 1.6, 1.7, 1.6, 1.2, 1.4, 1.6, 1.6, 1.5, 1.3, 1, 0.8, 0.7, 0.6, 0.45, 0.3];
  const hw = HOUR_W.reduce((a, b) => a + b, 0);
  tx(() => {
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(end.getTime() - i * 86400000).toISOString().slice(0, 10);
      const wd = new Date(d).getUTCDay(), weekend = wd === 0 || wd === 6;
      const pressure = 0.3 + 0.5 * Math.abs(Math.sin(i / 4.3)); // pressão concorrente simulada
      for (const dev of ["desktop", "mobile"]) {
        const imp = Math.round((weekend ? 900 : 2600) * (dev === "mobile" ? 0.8 : 1) * (0.9 + rnd() * 0.2));
        const is_ = 0.93 - pressure * 0.22 + rnd() * 0.03, rank = Math.max(0, 0.97 - is_ - 0.02), budget = 0.02;
        const ctr = 0.32 - pressure * 0.09, cpc = 0.95 + pressure * 1.1 + rnd() * 0.1;
        const clk = Math.round(imp * ctr);
        run("INSERT OR REPLACE INTO gads_daily (date,campaign,device,impressions,clicks,cost,conversions,impression_share,top_is,abs_top_is,rank_lost_is,budget_lost_is,is_demo,synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?)",
          [d, "Marca — Demonstração (fictício)", dev, imp, clk, round(clk * cpc, 2), round(clk * 0.06, 1), round(is_, 4), round(is_ - 0.05, 4), round(is_ - 0.3 - pressure * 0.1, 4), round(rank, 4), budget, at]);
      }
      const dayImp = weekend ? 1600 : 4700, dayClk = Math.round(dayImp * 0.27);
      HOUR_W.forEach((w, h) => {
        const c = Math.round(dayClk * w / hw), cpcH = 1.1 + (h >= 9 && h <= 17 ? 0.6 : 0) + rnd() * 0.2;
        run("INSERT OR REPLACE INTO gads_hourly (date,hour,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,1,?)", [d, h, Math.round(dayImp * w / hw), c, round(c * cpcH, 2), at]);
      });
      cities.forEach((m, k) => {
        const imp = Math.round(dayImp * 0.5 / (k + 1.5) * (0.85 + rnd() * 0.3)), c = Math.round(imp * 0.27);
        run("INSERT OR REPLACE INTO gads_geo (date,geo_id,city,uf,ibge,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,?,?,?,1,?)", [d, `demo-${m.ibge}`, m.name, m.uf, m.ibge, imp, c, round(c * 1.4, 2), at]);
      });
      terms.forEach((t, k) => {
        const imp = Math.round(dayImp * 0.6 / (k + 1.2)), c = Math.round(imp * 0.3);
        run("INSERT OR REPLACE INTO gads_terms (date,term,impressions,clicks,cost,is_demo,synced_at) VALUES (?,?,?,?,?,1,?)", [d, t, imp, c, round(c * 1.3, 2), at]);
      });
    }
    const advs = all<any>("SELECT id, name, primary_domain FROM advertisers WHERE is_demo=1 AND category NOT IN ('anunciante_irrelevante','canal_autorizado') ORDER BY score DESC LIMIT 4");
    advs.forEach((a, k) => {
      for (let j = 0; j < 3 + (k % 2); j++) {
        const first = new Date(end.getTime() - (40 + j * 11 + k * 5) * 86400000).toISOString(), last = new Date(end.getTime() - j * 3 * 86400000).toISOString();
        run(`INSERT OR IGNORE INTO transparency_creatives (advertiser_id, query, creative_id, tc_advertiser_id, tc_advertiser, format, target_domain, first_shown, last_shown, days_shown, details_link, image, fetched_at, evidence_id, is_demo)
          VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,NULL,1)`, [a.id, a.primary_domain, `CR-DEMO-${a.id}-${j}`, `AR-DEMO-${a.id}`, `${a.name} (fictício)`, "text", a.primary_domain, first, last,
          Math.round((+new Date(last) - +new Date(first)) / 86400000), at]);
      }
    });
  });
  return days;
}

if (process.argv[1]?.endsWith("seed-free.ts")) {
  const { bootstrap } = await import("./bootstrap.ts");
  bootstrap();
  const n = await seedFree();
  seedAutomationDemo();
  const { shutdownBrowser } = await import("./evidence.ts");
  await shutdownBrowser();
  console.log(`Modo sem custo: ${n} capturas assistidas de demonstração + relatórios de leilão fictícios.`);
  process.exit(0);
}
