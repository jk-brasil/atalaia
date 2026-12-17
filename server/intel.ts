import { all, get, insert, update, run } from "./db.ts";
import { stripAccents, nowIso, normalizeDomain, getSetting } from "./util.ts";
import { aiAvailable, aiMessage, textOf } from "./ai.ts";
import { sizing } from "./sizing.ts";
import { resolveScope } from "./geo.ts";

// ------------------------------------------------------------------ Sugestão de palavras-chave
const KEYBOARD_NEIGHBORS: Record<string, string> = { a: "s", e: "r", i: "o", o: "i", r: "e", s: "a", n: "m", m: "n" };
function typos(word: string) {
  const w = stripAccents(word);
  const out = new Set<string>();
  for (let i = 0; i < w.length; i++) {
    out.add(w.slice(0, i) + w.slice(i + 1)); // omissão
    if (i < w.length - 1) out.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)); // transposição
    if (KEYBOARD_NEIGHBORS[w[i]]) out.add(w.slice(0, i) + KEYBOARD_NEIGHBORS[w[i]] + w.slice(i + 1));
  }
  out.add(w + w[w.length - 1]);
  out.delete(w);
  return [...out].filter((x) => x.length >= 4).slice(0, 6);
}

export async function suggestKeywords(brandId: number) {
  const brand = get<any>("SELECT * FROM brands WHERE id=?", [brandId]);
  const products = all<any>("SELECT * FROM products WHERE brand_id=?", [brandId]);
  const existing = new Set(all<any>("SELECT term FROM keywords").map((k) => stripAccents(k.term)));
  const s: { term: string; intent: string; weight: number; rationale: string; product_id?: number }[] = [];
  const b = brand.name;
  for (const t of typos(b)) s.push({ term: t, intent: "variacao", weight: 2, rationale: "Erro ortográfico provável (omissão/transposição/tecla vizinha)" });
  for (const c of ["erp", "sistema", "software", "hcm", "folha de pagamento", "gestão empresarial"]) s.push({ term: `${b} ${c}`.toLowerCase(), intent: "produto", weight: 3, rationale: "Combinação marca + categoria" });
  for (const c of ["alternativa", "concorrente", "vs", "comparativo", "ou"]) s.push({ term: `${c} ${b}`.toLowerCase(), intent: "comparativo", weight: 4, rationale: "Termo comparativo/substituição com alta intenção de troca" });
  for (const p of products) {
    for (const c of ["preço", "demonstração", "login", "suporte", "implantação"]) s.push({ term: `${p.name} ${c}`.toLowerCase(), intent: c === "preço" || c === "demonstração" ? "comercial" : "institucional", weight: c === "preço" ? 5 : 3, rationale: `Intenção ${c} para produto`, product_id: p.id });
  }
  let ai: any[] = [];
  if (aiAvailable()) {
    try {
      const res = await aiMessage("sugestao_palavras", {
        system: "Você sugere palavras-chave de pesquisa no Google em português do Brasil para monitoramento de uso indevido de marca em anúncios. Responda somente JSON.",
        messages: [{ role: "user", content: `Marca: ${b}. Produtos: ${products.map((p) => p.name).join(", ")}. Termos já monitorados: ${[...existing].slice(0, 80).join("; ")}.\nSugira até 15 novos termos com potencial de concorrentes anunciarem. Formato: [{"term":"...","intent":"institucional|produto|comercial|variacao|comparativo","weight":1-5,"rationale":"..."}]` }],
        effort: "low", maxTokens: 4000,
      });
      const m = textOf(res).match(/\[[\s\S]*\]/);
      ai = m ? JSON.parse(m[0]).filter((x: any) => typeof x?.term === "string").map((x: any) => ({ ...x, rationale: `IA: ${x.rationale || ""}` })) : [];
    } catch { ai = []; }
  }
  const active = all<any>("SELECT * FROM monitors WHERE status='active'");
  let locs = 27, runsPerDay = 24, devices = 2, provider = "dataforseo";
  if (active[0]) { const g = JSON.parse(active[0].geo); locs = g.samplePerRun || resolveScope(g).length; runsPerDay = Math.floor(1440 / active[0].frequency_minutes); devices = JSON.parse(active[0].devices).length; provider = active[0].provider; }
  const perTerm = sizing({ keywords: 1, locations: locs, devices, runsPerDay, provider }).costBRL.totalMonthly;
  let created = 0;
  for (const x of [...s, ...ai]) {
    const key = stripAccents(x.term);
    if (existing.has(key)) continue;
    existing.add(key);
    insert("keywords", { term: x.term, brand_id: brandId, product_id: x.product_id, intent: x.intent, weight: Math.min(5, Math.max(1, Number(x.weight) || 3)), status: "suggested", origin: x.rationale.startsWith("IA") ? "ia" : "regras", rationale: x.rationale, est_monthly_cost: perTerm });
    created++;
  }
  return { created, estMonthlyCostPerTerm: perTerm, basis: { locations: locs, runsPerDay, devices, provider } };
}

// ------------------------------------------------------------------ Enriquecimento passivo de anunciantes
/** Métodos passivos: lê apenas a página inicial pública do domínio exibido (nunca a URL de destino do anúncio,
 * para não gerar cliques pagos), extrai CNPJ/contatos publicados e consulta dados cadastrais abertos (BrasilAPI). */
export async function enrichAdvertiser(id: number) {
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [id]);
  if (!adv?.primary_domain || adv.primary_domain.endsWith(".example")) return { skipped: true, reason: "Domínio fictício ou ausente" };
  const found: any[] = [];
  const now = nowIso();
  let html = "";
  try {
    const r = await fetch(`https://${adv.primary_domain}/`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BrandProtectionBot/1.0)" }, redirect: "follow", signal: AbortSignal.timeout(15000) });
    html = (await r.text()).slice(0, 800000);
    const finalHost = normalizeDomain(r.url);
    if (finalHost && finalHost !== adv.primary_domain) {
      insert("relationships", { from_type: "dominio", from_id: adv.primary_domain, to_type: "dominio", to_id: finalHost, kind: "redirecionamento", source: "Redirecionamento HTTP da página inicial", confidence: 0.9 });
      found.push({ field: "redirecionamento", value: finalHost });
    }
  } catch (e: any) { return { error: `Não foi possível acessar o site: ${e.message}` }; }
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ");
  const cnpj = (text.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/) || [])[0];
  const emails = [...new Set((text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).map((e) => e.toLowerCase()))].slice(0, 10);
  const title = (html.match(/<title>([^<]{2,120})<\/title>/i) || [])[1]?.trim();
  if (title) { insert("advertiser_facts", { advertiser_id: id, field: "titulo_site", value: title, source: `Página inicial ${adv.primary_domain}`, obtained_at: now, confidence: 0.6 }); found.push({ field: "titulo_site", value: title }); }
  for (const e of emails) {
    const area = /juridic|legal|advoc/.test(e) ? "juridico" : /marketing|mkt|comunica/.test(e) ? "marketing" : "atendimento";
    if (!get("SELECT 1 FROM advertiser_contacts WHERE advertiser_id=? AND email=?", [id, e])) {
      insert("advertiser_contacts", { advertiser_id: id, email: e, area, source: `Publicado em ${adv.primary_domain}`, obtained_at: now, confidence: 0.7 });
      found.push({ field: "contato", value: e });
    }
  }
  // Páginas de agências/afiliados frequentemente se identificam no rodapé
  const agency = (text.match(/(?:desenvolvido|criado|feito)\s+por\s+([A-Z][\w&.\- ]{2,40})/i) || [])[1];
  if (agency) insert("relationships", { from_type: "anunciante", from_id: adv.name, to_type: "agencia", to_id: agency.trim(), kind: "agencia (rodapé)", source: `Rodapé de ${adv.primary_domain}`, confidence: 0.5 });
  if (cnpj) {
    const digits = cnpj.replace(/\D/g, "");
    update("advertisers", id, { cnpj: digits });
    insert("advertiser_facts", { advertiser_id: id, field: "cnpj", value: digits, source: `Publicado em ${adv.primary_domain}`, obtained_at: now, confidence: 0.75 });
    found.push({ field: "cnpj", value: digits });
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const j: any = await r.json();
        update("advertisers", id, { legal_name: j.razao_social, sector: j.cnae_fiscal_descricao, country: "Brasil" });
        for (const [field, value] of [["razao_social", j.razao_social], ["cnae", j.cnae_fiscal_descricao], ["municipio_sede", `${j.municipio}/${j.uf}`], ["situacao", j.descricao_situacao_cadastral]])
          if (value) insert("advertiser_facts", { advertiser_id: id, field, value, source: "BrasilAPI (dados abertos da Receita Federal)", obtained_at: now, confidence: 0.95, validation: "automatica" });
        found.push({ field: "razao_social", value: j.razao_social });
      }
    } catch {}
  }
  return { found };
}

/** Relacionamentos por evidência passiva: domínios distintos com o mesmo CNPJ ou mesmo texto de anúncio. */
export function detectRelationships() {
  let n = 0;
  const byCnpj = all<any>("SELECT cnpj, GROUP_CONCAT(id) ids, GROUP_CONCAT(name, '|') names FROM advertisers WHERE cnpj IS NOT NULL GROUP BY cnpj HAVING COUNT(*)>1");
  for (const g of byCnpj) {
    const names = g.names.split("|");
    for (let i = 1; i < names.length; i++) if (!get("SELECT 1 FROM relationships WHERE from_id=? AND to_id=? AND kind='mesmo CNPJ'", [names[0], names[i]])) { insert("relationships", { from_type: "anunciante", from_id: names[0], to_type: "anunciante", to_id: names[i], kind: "mesmo CNPJ", source: "Cadastro", confidence: 0.95 }); n++; }
  }
  const sameCopy = all<any>(`SELECT a.ad_hash, GROUP_CONCAT(DISTINCT adv.name) advs FROM ads a JOIN advertisers adv ON adv.id=a.advertiser_id WHERE a.is_own=0
    GROUP BY substr(a.title,1,40) HAVING COUNT(DISTINCT a.advertiser_id) > 1 LIMIT 50`);
  for (const g of sameCopy) {
    const names = String(g.advs).split(",");
    for (let i = 1; i < names.length; i++) if (!get("SELECT 1 FROM relationships WHERE from_id=? AND to_id=? AND kind='criativo semelhante'", [names[0], names[i]])) { insert("relationships", { from_type: "anunciante", from_id: names[0], to_type: "anunciante", to_id: names[i], kind: "criativo semelhante", source: "Biblioteca de anúncios", confidence: 0.55 }); n++; }
  }
  return { created: n };
}
void run; void getSetting;
