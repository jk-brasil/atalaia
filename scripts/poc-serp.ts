/**
 * Prova de conceito de SERP com fornecedores REAIS (npm run poc).
 * - Consulta termos de marca em localidades brasileiras específicas, nos fornecedores configurados no .env.
 * - Separa anúncios pagos de resultados orgânicos, registra localização reportada, custo, latência e captura.
 * - Sem credenciais, o fornecedor é reportado como BLOQUEADO, com o que falta. Nada é simulado aqui.
 * - Métodos passivos: apenas leitura da SERP via API do fornecedor; nenhum clique em anúncio.
 * Uso: npm run poc -- [--terms "Senior ERP,Senior HCM"] [--cities 4209102,3550308] [--device desktop|mobile|both]
 */
import "../server/env.ts";
import fs from "node:fs";
import path from "node:path";
import { PROVIDERS } from "../server/providers/index.ts";
import type { SerpQuery } from "../server/providers/types.ts";
import { sha256 } from "../server/util.ts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const terms = arg("terms", "Senior Sistemas,Senior ERP").split(",").map((s) => s.trim()).filter(Boolean);
const ibges = arg("cities", "4209102,3550308,4106902,5300108").split(",").map(Number);
const devArg = arg("device", "desktop");
const devices = (devArg === "both" ? ["desktop", "mobile"] : [devArg]) as ("desktop" | "mobile")[];

// Base oficial de municípios (IBGE) — mesma usada pela plataforma
const dataDir = process.env.DATA_DIR || path.resolve("data");
const csv = fs.readFileSync(path.join(dataDir, "geo", "municipios.csv"), "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
const head = csv[0].split(",");
const col = (n: string) => head.indexOf(n);
const est = fs.readFileSync(path.join(dataDir, "geo", "estados.csv"), "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
const eh = est[0].split(",");
const ufByCode = new Map(est.slice(1).filter(Boolean).map((l) => { const c = l.split(","); return [c[eh.indexOf("codigo_uf")], { uf: c[eh.indexOf("uf")], name: c[eh.indexOf("nome")] }]; }));
const muns = new Map<number, any>();
for (const line of csv.slice(1)) {
  if (!line) continue;
  const c = line.split(",");
  muns.set(Number(c[col("codigo_ibge")]), { ibge: Number(c[col("codigo_ibge")]), name: c[col("nome")], uf: ufByCode.get(c[col("codigo_uf")])?.uf || "", stateName: ufByCode.get(c[col("codigo_uf")])?.name, lat: Number(c[col("latitude")]), lon: Number(c[col("longitude")]) });
}

const outDir = path.join(dataDir, "poc", new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(outDir, { recursive: true });
const report: any = { startedAt: new Date().toISOString(), terms, cities: ibges, devices, providers: {} as Record<string, any> };

const MISSING: Record<string, string> = {
  dataforseo: "DATAFORSEO_LOGIN e DATAFORSEO_PASSWORD (conta DataForSEO com saldo)",
  serpapi: "SERPAPI_KEY (plano SerpApi)",
  brightdata: "BRIGHTDATA_API_TOKEN e BRIGHTDATA_ZONE (zona SERP API contratada)",
};

for (const p of Object.values(PROVIDERS)) {
  if (p.id === "demo") continue;
  if (!p.configured()) {
    report.providers[p.id] = { status: "bloqueado", missing: MISSING[p.id], capabilities: p.capabilities };
    console.log(`✗ ${p.label}: BLOQUEADO — falta ${MISSING[p.id]}`);
    continue;
  }
  const runs: any[] = [];
  for (const term of terms) for (const ibge of ibges) for (const device of devices) {
    const m = muns.get(ibge);
    if (!m) { console.log(`  município ${ibge} não encontrado na base`); continue; }
    const q: SerpQuery = { term, device, location: m, language: "pt-BR", wantScreenshot: true };
    const t0 = Date.now();
    try {
      const r = await p.search(q);
      const base = `${p.id}-${ibge}-${device}-${sha256(term).slice(0, 6)}`;
      fs.writeFileSync(path.join(outDir, base + ".json"), JSON.stringify(r.rawJson, null, 2));
      if (r.rawHtml) fs.writeFileSync(path.join(outDir, base + ".html"), r.rawHtml);
      if (r.screenshot) fs.writeFileSync(path.join(outDir, base + (r.screenshot.mime.includes("png") ? ".png" : ".bin")), r.screenshot.data);
      runs.push({ term, city: `${m.name}/${m.uf}`, device, ms: Date.now() - t0, observedLocation: r.observedLocation, ads: r.ads.map((a) => ({ pos: a.position, block: a.block, domain: a.domain, title: a.title })),
        organic: r.organicDomains.length, screenshot: r.screenshot ? (r.screenshot.original ? "original" : "reconstrução (não é captura original)") : "não", costUsd: r.cost });
      console.log(`✓ ${p.label} · "${term}" · ${m.name}/${m.uf} · ${device}: ${r.ads.length} anúncio(s), ${r.organicDomains.length} orgânicos, local reportado: ${r.observedLocation ?? "—"}`);
    } catch (e: any) {
      runs.push({ term, city: `${m.name}/${m.uf}`, device, ms: Date.now() - t0, error: e.message });
      console.log(`✗ ${p.label} · "${term}" · ${m.name}/${m.uf}: ${e.message}`);
    }
  }
  const ok = runs.filter((r) => !r.error);
  report.providers[p.id] = { status: ok.length ? "validado" : "falhou", runs, successRate: runs.length ? ok.length / runs.length : 0,
    avgMs: ok.length ? Math.round(ok.reduce((s, r) => s + r.ms, 0) / ok.length) : null, totalCostUsd: ok.reduce((s, r) => s + (r.costUsd || 0), 0), capabilities: p.capabilities };
}
fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
console.log(`\nRelatório: ${path.relative(process.cwd(), path.join(outDir, "report.json"))}`);
