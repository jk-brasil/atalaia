import { all, get, J, insert, update } from "./db.ts";
import { stripAccents, sha256, normalizeDomain, rootDomain, nowIso } from "./util.ts";

// ------------------------------------------------------------------ Análise semântica determinística
const RULES: { key: string; label: string; re: RegExp }[] = [
  { key: "comparacao", label: "Comparação direta", re: /\b(vs\.?|versus|compar[ae]|melhor (que|do que)|superior a|mais rapid[ao] que|\d+% mais)\b/ },
  { key: "migracao", label: "Oferta de migração", re: /\b(migr[ae]|migracao|migrar|saia d[oa]|deixe (o|a)|chega de)\b/ },
  { key: "substituicao", label: "Substituição de fornecedor", re: /\b(troqu?e|substitu[ai]|alternativa|em vez d[eo]|troca de (erp|sistema|fornecedor))\b/ },
  { key: "site_oficial", label: "Indício de apresentação como site oficial", re: /\b(site oficial|oficial|suporte oficial|atendimento oficial|canal oficial)\b/ },
  { key: "oferta", label: "Oferta / desconto", re: /(\d+\s?%\s?(off|de desconto)|desconto|gratis|gratuito|free|sem custo|promo|black friday|meses gratis)/ },
  { key: "cta", label: "Chamada para ação", re: /\b(agende|solicite|fale com|ligue|teste gratis|demonstracao|peca|contrate|baixe|cadastre)\b/ },
  { key: "alegacao", label: "Alegação comercial relevante", re: /\b(lider|numero 1|n[ºo°]\s?1|mais de [\d.]+ (mil )?clientes|melhor erp|garantid[oa]|\d+% (mais|menos))\b/ },
];

export function brandTerms(brandId?: number) {
  const brands = brandId ? all<any>("SELECT * FROM brands WHERE id=?", [brandId]) : all<any>("SELECT * FROM brands");
  const products = brandId ? all<any>("SELECT name FROM products WHERE brand_id=?", [brandId]) : all<any>("SELECT name FROM products");
  const terms = new Set<string>();
  for (const b of brands) { terms.add(stripAccents(b.name)); for (const a of J<string[]>(b.aliases, [])) terms.add(stripAccents(a)); }
  for (const p of products) terms.add(stripAccents(p.name));
  return [...terms].filter((t) => t.length >= 3);
}

export function analyzeAd(ad: { title: string; description: string; displayUrl?: string; domain?: string | null }, terms: string[]) {
  const text = stripAccents(`${ad.title} ${ad.description}`);
  const url = stripAccents(`${ad.displayUrl || ""} ${ad.domain || ""}`);
  const flags = RULES.filter((r) => r.re.test(text)).map((r) => ({ key: r.key, label: r.label, match: (text.match(r.re) || [""])[0] }));
  const brandHits = terms.filter((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text));
  const brandInUrl = terms.filter((t) => url.includes(t.replace(/\s+/g, "")) || url.includes(t.replace(/\s+/g, "-")));
  const explicit = brandHits.length > 0 || brandInUrl.length > 0;
  if (explicit) flags.unshift({ key: "uso_marca", label: "Uso explícito da marca", match: [...brandHits, ...brandInUrl].join(", ") });
  if (brandInUrl.length) flags.push({ key: "marca_no_dominio", label: "Marca no domínio/URL exibida", match: brandInUrl.join(", ") });
  const has = (k: string) => flags.some((f) => f.key === k);
  // potencial de confusão (0..1) — classificação indicativa; avaliação jurídica permanece humana
  let confusion = 0;
  if (has("site_oficial") && explicit) confusion = 1;
  else if (has("marca_no_dominio")) confusion = 0.85;
  else if (explicit && brandHits.some((b) => stripAccents(ad.title).includes(b))) confusion = 0.6;
  else if (has("comparacao") || has("substituicao") || has("migracao")) confusion = 0.35;
  else if (explicit) confusion = 0.3;
  return { flags, explicit, confusion, engine: "regras-v1", disclaimer: "Classificação automática indicativa. Enquadramento jurídico depende de avaliação humana." };
}

export const adHash = (ad: { title: string; description: string; domain?: string | null }) =>
  sha256(stripAccents(`${ad.domain}|${ad.title}|${ad.description}`).replace(/\s+/g, " ").trim());

// ------------------------------------------------------------------ Regras de canais e parceiros
export const PARTNER_STATUS: Record<string, { label: string; severity: number }> = {
  proprio: { label: "Anúncio da própria marca", severity: 0 },
  autorizado: { label: "Parceiro autorizado em território permitido", severity: 0 },
  fora_territorio: { label: "Parceiro autorizado fora do território", severity: 2 },
  produto_nao_autorizado: { label: "Parceiro anunciando produto não autorizado", severity: 2 },
  termo_restrito: { label: "Parceiro utilizando termo restrito", severity: 3 },
  posicionamento: { label: "Parceiro violando regra de posicionamento", severity: 2 },
  autorizacao_expirada: { label: "Autorização expirada", severity: 3 },
  sem_autorizacao: { label: "Anunciante sem autorização cadastrada", severity: 3 },
  irrelevante: { label: "Anunciante classificado como irrelevante", severity: 0 },
};

export function findPartner(domain: string | null, advertiserId?: number | null) {
  const partners = all<any>("SELECT * FROM partners WHERE status!='inativo'");
  const root = domain ? rootDomain(domain) : null;
  return partners.find((p) =>
    (advertiserId && p.advertiser_id === advertiserId) ||
    (root && J<string[]>(p.domains, []).some((d) => { const n = normalizeDomain(d); return n && (n === domain || rootDomain(n) === root); })));
}

export function classifyPartner(ctx: { domain: string | null; advertiserId?: number | null; advertiserCategory?: string; term: string; productName?: string | null; uf: string; aboveBrand: boolean; position: number; date: string }) {
  if (ctx.advertiserCategory === "anunciante_irrelevante") return { status: "irrelevante", partnerId: null, reasons: ["Anunciante marcado como irrelevante"] };
  const p = findPartner(ctx.domain, ctx.advertiserId);
  if (!p) return { status: "sem_autorizacao", partnerId: null, reasons: ["Nenhuma autorização cadastrada para o domínio/anunciante"] };
  const reasons: string[] = [];
  const d = ctx.date.slice(0, 10);
  if ((p.valid_to && d > p.valid_to) || (p.valid_from && d < p.valid_from)) return { status: "autorizacao_expirada", partnerId: p.id, reasons: [`Vigência ${p.valid_from || "—"} a ${p.valid_to || "—"}`] };
  const term = stripAccents(ctx.term);
  const restricted = J<string[]>(p.restricted_keywords, []).find((k) => term.includes(stripAccents(k)));
  if (restricted) return { status: "termo_restrito", partnerId: p.id, reasons: [`Termo restrito: "${restricted}"`] };
  const allowedKw = J<string[]>(p.allowed_keywords, []);
  if (allowedKw.length && !allowedKw.some((k) => term.includes(stripAccents(k)))) reasons.push("Termo fora da lista de palavras permitidas");
  const products = J<string[]>(p.products, []);
  if (products.length && ctx.productName && !products.some((x) => stripAccents(ctx.productName!).includes(stripAccents(x)))) return { status: "produto_nao_autorizado", partnerId: p.id, reasons: [`Produto ${ctx.productName} não autorizado`] };
  const terr = J<string[]>(p.territories, []);
  if (terr.length && !terr.includes(ctx.uf)) return { status: "fora_territorio", partnerId: p.id, reasons: [`UF ${ctx.uf} fora do território (${terr.join(", ")})`] };
  if ((!p.may_be_above_brand && ctx.aboveBrand) || (p.max_position && ctx.position < p.max_position)) return { status: "posicionamento", partnerId: p.id, reasons: ["Anúncio acima da marca ou acima da posição permitida"] };
  if (reasons.length) return { status: "termo_restrito", partnerId: p.id, reasons };
  return { status: "autorizado", partnerId: p.id, reasons: ["Dentro das regras cadastradas"] };
}

/** Reclassifica ocorrências recentes após mudança nas regras de parceiros (revisão manual continua possível). */
export function reclassifyAds(sinceIso: string) {
  const ads = all<any>(`SELECT a.*, adv.category, p.name product_name FROM ads a LEFT JOIN advertisers adv ON adv.id=a.advertiser_id
    LEFT JOIN products p ON p.id=a.product_id WHERE a.is_own=0 AND a.observed_at>=?`, [sinceIso]);
  let changed = 0;
  for (const a of ads) {
    const c = classifyPartner({ domain: a.domain, advertiserId: a.advertiser_id, advertiserCategory: a.category, term: a.term, productName: a.product_name, uf: a.uf, aboveBrand: !!a.above_brand, position: a.position, date: a.observed_at });
    if (c.status !== a.partner_status) { update("ads", a.id, { partner_status: c.status, partner_id: c.partnerId }); changed++; }
  }
  return { checked: ads.length, changed };
}

// ------------------------------------------------------------------ Anunciantes
export function resolveAdvertiser(domain: string | null, nameHint: string | null, isDemo: boolean) {
  if (!domain) return null;
  const known = get<any>("SELECT advertiser_id FROM advertiser_domains WHERE domain=?", [domain]);
  if (known) return { id: known.advertiser_id, created: false };
  const root = rootDomain(domain);
  const byRoot = get<any>("SELECT advertiser_id FROM advertiser_domains WHERE domain=?", [root]);
  if (byRoot) {
    insert("advertiser_domains", { domain, advertiser_id: byRoot.advertiser_id, source: "subdomínio do domínio raiz", confidence: 0.9, validated: 0 });
    return { id: byRoot.advertiser_id, created: false };
  }
  const now = nowIso();
  const name = nameHint || root.split(".")[0].replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const partner = findPartner(domain, null);
  const id = insert("advertisers", {
    name, website: `https://${root}`, primary_domain: root, category: partner ? "canal_autorizado" : "em_investigacao", first_seen: now, last_seen: now, is_demo: isDemo ? 1 : 0,
  });
  insert("advertiser_domains", { domain: root, advertiser_id: id, source: "domínio exibido no anúncio", confidence: 0.95, validated: 0 });
  if (domain !== root) insert("advertiser_domains", { domain, advertiser_id: id, source: "domínio exibido no anúncio", confidence: 0.95, validated: 0 });
  insert("advertiser_facts", { advertiser_id: id, field: "website", value: `https://${root}`, source: "Anúncio observado (domínio exibido)", obtained_at: now, confidence: 0.95, validation: "automatica" });
  if (nameHint) insert("advertiser_facts", { advertiser_id: id, field: "nome_comercial", value: nameHint, source: "Rótulo do anunciante informado pelo fornecedor de SERP", obtained_at: now, confidence: 0.7, validation: "pendente" });
  if (partner) {
    update("partners", partner.id, { advertiser_id: id });
  }
  return { id, created: true };
}

export const CATEGORY_LABEL: Record<string, string> = {
  concorrente_direto: "Concorrente direto", concorrente_indireto: "Concorrente indireto", canal_autorizado: "Canal autorizado",
  parceiro_comercial: "Parceiro comercial", afiliado: "Afiliado", agencia: "Agência", marketplace: "Marketplace",
  anunciante_irrelevante: "Anunciante irrelevante", possivel_representacao_indevida: "Possível representação indevida", em_investigacao: "Em investigação",
};
