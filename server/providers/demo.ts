import type { SerpProvider, SerpQuery, SerpResult, ObservedAd } from "./types.ts";

/** Anunciantes FICTÍCIOS usados exclusivamente no modo demonstração. Domínios .example são reservados (RFC 2606). */
export const DEMO_ADVERTISERS = [
  { name: "Nimbus Gestão", domain: "nimbusgestao.example", category: "concorrente_direto", sector: "Software ERP", aggr: 0.34, ufs: ["SP", "PR", "SC", "RS", "MG"], brandUse: 0.4, products: ["ERP", "WMS"],
    titles: ["Alternativa ao {brand} | ERP Nimbus", "Migre do {brand} em 30 dias", "ERP completo para indústria"], descs: ["Troque seu ERP sem dor de cabeça. Migração assistida e 3 meses grátis.", "Compare: implantação 40% mais rápida. Agende uma demonstração."] },
  { name: "Orbe Sistemas", domain: "orbesistemas.example", category: "concorrente_direto", sector: "Software de gestão", aggr: 0.22, ufs: ["SP", "RJ", "MG", "BA", "PE", "CE"], brandUse: 0.15, products: ["HCM", "ERP"],
    titles: ["Software de Gestão Orbe", "HCM na nuvem | Orbe", "Gestão de pessoas completa"], descs: ["Folha, ponto e benefícios em uma única plataforma. Teste grátis.", "Mais de 5 mil clientes. Solicite uma proposta hoje."] },
  { name: "Vértice Cloud", domain: "verticecloud.example", category: "concorrente_indireto", sector: "SaaS", aggr: 0.12, ufs: ["SP", "PR", "GO", "DF"], brandUse: 0.05, products: ["TMS"],
    titles: ["TMS em nuvem | Vértice", "Gestão de transporte inteligente"], descs: ["Reduza custos de frete em até 18%. Fale com um especialista."] },
  { name: "Portal Comparador B2B", domain: "comparadorb2b.example", category: "marketplace", sector: "Comparador de software", aggr: 0.1, ufs: ["SP", "RJ", "MG", "PR", "RS", "SC", "BA", "PE"], brandUse: 0.7, products: ["ERP", "HCM"],
    titles: ["{brand} vs concorrentes — compare preços", "Preço do {brand} 2026"], descs: ["Compare os melhores ERPs do Brasil. Avaliações reais e preços atualizados."] },
  { name: "Senior Oficial Suporte", domain: "suporte-senior-erp.example", category: "possivel_representacao_indevida", sector: "Desconhecido", aggr: 0.05, ufs: ["SP", "PR", "SC"], brandUse: 1, products: ["ERP"],
    titles: ["{brand} Site Oficial | Suporte", "Suporte {brand} 24h"], descs: ["Atendimento oficial {brand}. Ligue agora e resolva seu problema."] },
  { name: "Integra Parceira Sul", domain: "integraparceira.example", category: "canal_autorizado", sector: "Revenda Senior", aggr: 0.16, ufs: ["PR", "SC", "RS", "SP"], brandUse: 0.9, products: ["ERP", "HCM"],
    titles: ["{brand} ERP | Canal Integra", "Implantação {brand} no Sul"], descs: ["Canal autorizado {brand}. Especialistas em implantação e suporte."] },
  { name: "Atlas Software House", domain: "atlassoftware.example", category: "em_investigacao", sector: "Software", aggr: 0.07, ufs: ["MG", "GO", "MT", "MS"], brandUse: 0.3, products: ["WMS"],
    titles: ["WMS para centros de distribuição", "Substitua seu WMS atual"], descs: ["Controle de estoque em tempo real. Sem fidelidade."] },
  { name: "Agência Clique Mais", domain: "cliquemais-agencia.example", category: "agencia", sector: "Marketing digital", aggr: 0.04, ufs: ["SP"], brandUse: 0.2, products: ["ERP"],
    titles: ["Leads para software ERP"], descs: ["Gere demanda qualificada para seu software."] },
];

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
}

export function demoSerp(q: SerpQuery & { brandName?: string; ownDomain?: string; at?: Date }): SerpResult {
  const at = q.at || new Date();
  const hourSeed = at.toISOString().slice(0, 13);
  const r = rng(`${q.term}|${q.location.ibge}|${q.device}|${hourSeed}`);
  const hour = (at.getUTCHours() + 21) % 24; // aproximação horário de Brasília
  const peak = hour >= 8 && hour <= 18 ? 1.35 : 0.6;
  const commercial = /pre[cç]o|contratar|demonstra|software|sistema|erp/i.test(q.term) ? 1.3 : 0.9;
  const brand = q.brandName || "Senior";
  const ads: ObservedAd[] = [];
  const candidates = DEMO_ADVERTISERS.filter((a) => a.ufs.includes(q.location.uf) || r() < 0.08);
  for (const a of candidates) {
    if (r() < a.aggr * peak * commercial * (q.device === "mobile" ? 0.85 : 1)) {
      const t = a.titles[Math.floor(r() * a.titles.length)].replaceAll("{brand}", brand);
      const d = a.descs[Math.floor(r() * a.descs.length)].replaceAll("{brand}", brand);
      ads.push({ position: 0, block: "top", title: t, description: d, displayUrl: `https://www.${a.domain}/${q.device === "mobile" ? "m" : "erp"}`, domain: a.domain, targetUrl: `https://www.${a.domain}/lp?utm_source=google`, advertiserName: a.name, extensions: [] });
    }
  }
  const ownPresent = r() < 0.78;
  if (ownPresent) {
    const own: ObservedAd = { position: 0, block: "top", title: `${brand} Sistemas | Site Oficial`, description: "Soluções de ERP, HCM e Logística. Fale com um consultor.", displayUrl: `https://www.${q.ownDomain || "senior.com.br"}`, domain: q.ownDomain || "senior.com.br", targetUrl: `https://www.${q.ownDomain || "senior.com.br"}`, advertiserName: brand, extensions: [] };
    const idx = Math.floor(r() * (ads.length + 1) * 0.7);
    ads.splice(Math.min(idx, ads.length), 0, own);
  }
  ads.forEach((a, i) => { a.position = i + 1; a.block = i < 4 ? "top" : "bottom"; });
  return {
    provider: "demo", requestId: `DEMO-${Math.floor(r() * 1e9).toString(36).toUpperCase()}`,
    observedLocation: `${q.location.name}/${q.location.uf} (simulado)`, egressIp: null, ads,
    organicDomains: [{ position: 1, domain: q.ownDomain || "senior.com.br" }],
    rawJson: { synthetic: true, term: q.term, location: q.location, device: q.device, ads }, rawHtml: null,
    screenshot: q.wantScreenshot && ads.length ? { data: Buffer.from(syntheticSvg(q, ads)), mime: "image/svg+xml", original: false, note: "Ilustração sintética do modo demonstração — não é captura original." } : null,
    cost: 0, synthetic: true,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
export function syntheticSvg(q: SerpQuery, ads: ObservedAd[]) {
  const w = q.device === "mobile" ? 420 : 900;
  const rows = ads.map((a, i) => `
    <g transform="translate(24, ${120 + i * 96})">
      <text font-size="12" fill="#202124" font-weight="700">Patrocinado</text>
      <text y="18" font-size="13" fill="#4d5156">${esc(a.displayUrl)}</text>
      <text y="42" font-size="19" fill="#1a0dab">${esc(a.title)}</text>
      <text y="64" font-size="13" fill="#4d5156">${esc(a.description.slice(0, q.device === "mobile" ? 55 : 110))}</text>
    </g>`).join("");
  const h = 160 + ads.length * 96;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Arial, sans-serif">
  <rect width="100%" height="100%" fill="#fff"/>
  <rect x="16" y="20" width="${w - 32}" height="44" rx="22" fill="#fff" stroke="#dfe1e5"/>
  <text x="40" y="48" font-size="16" fill="#202124">${esc(q.term)}</text>
  <text x="24" y="92" font-size="12" fill="#70757a">${esc(q.location.name)}/${q.location.uf} · ${q.device}</text>
  ${rows}
  <g transform="rotate(-18 ${w / 2} ${h / 2})"><text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="${q.device === "mobile" ? 22 : 38}" fill="#d93025" fill-opacity="0.28" font-weight="700">DEMONSTRAÇÃO — DADO SINTÉTICO</text></g>
</svg>`;
}

export const demo: SerpProvider = {
  id: "demo",
  label: "Demonstração (dados sintéticos)",
  configured: () => true,
  capabilities: { cityLevel: true, mobile: true, originalScreenshot: false, rawHtml: false, adRects: false, notes: "Gera SERPs fictícias para avaliação da plataforma. Nunca usar como evidência." },
  async search(q) { return demoSerp(q as any); },
};
