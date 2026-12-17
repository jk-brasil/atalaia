/**
 * Localização de contatos por busca booleana (LinkedIn + Google), com e-mail SUGERIDO, nunca confirmado automaticamente.
 *
 * O que faz:
 *  1. Monta strings booleanas para o Google (site:linkedin.com/in, menções a "@dominio") e para a busca de pessoas do LinkedIn.
 *     A busca no LinkedIn é aberta por uma pessoa logada: a plataforma não acessa nem raspa o LinkedIn.
 *  2. Opcionalmente executa as buscas do Google pelo SerpApi (fornecedor autorizado, dentro da cota), lendo apenas
 *     título e trecho dos resultados. Resposta bruta preservada como evidência.
 *  3. Deduz o padrão de e-mail do domínio a partir de e-mails públicos e de contatos já validados.
 *  4. Verifica sintaxe e registro MX do domínio. NÃO faz sondagem SMTP (RCPT TO): é pouco confiável (catch-all),
 *     pode bloquear o IP de envio e equivale a testar caixas de terceiros sem autorização.
 * Resultado: e-mail com validação "sugerido". Ele não entra como destinatário de comunicação até uma pessoa validar.
 * LGPD: contato profissional para finalidade específica (notificação de uso de marca); a fonte e a data ficam registradas.
 */
import dns from "node:dns/promises";
import { get, all, insert } from "./db.ts";
import { nowIso, normalizeDomain, stripAccents, audit } from "./util.ts";
import { storeEvidence } from "./evidence.ts";
import { freeModeBlock, recordUsage } from "./quota.ts";

type Fetch = typeof fetch;
const PARTICLES = new Set(["da", "de", "do", "das", "dos", "e", "di", "del", "van", "von"]);
const q = (s: string) => `"${s.replace(/"/g, "").trim()}"`;
/** Nome comercial para busca: sem parênteses e sem sufixos societários (Ltda., S.A., ME, EIRELI...). */
export const cleanCompany = (s: string) => s.replace(/\([^)]*\)/g, " ").replace(/[,.]?\s+\b(ltda|s\/?\.?a\.?|me|epp|eireli|s\.?a)\.?\s*$/i, "").replace(/\s+/g, " ").trim();

/** Partes do nome normalizadas para e-mail: { first, last, middle[] } */
export function nameParts(name: string) {
  const toks = stripAccents(name).toLowerCase().replace(/[^a-z\s'-]/g, " ").replace(/['-]/g, "").split(/\s+/).filter((t) => t && !PARTICLES.has(t));
  if (!toks.length) return null;
  return { first: toks[0], last: toks.length > 1 ? toks[toks.length - 1] : "", middle: toks.slice(1, -1) };
}

/** Padrões de e-mail corporativo mais comuns no Brasil, em ordem de frequência estimada. */
export const PATTERNS: { id: string; label: string; make: (p: { first: string; last: string }) => string | null; prior: number }[] = [
  { id: "first.last", label: "nome.sobrenome", make: (p) => p.last ? `${p.first}.${p.last}` : null, prior: 0.3 },
  { id: "first", label: "nome", make: (p) => p.first, prior: 0.14 },
  { id: "flast", label: "inicial+sobrenome", make: (p) => p.last ? `${p.first[0]}${p.last}` : null, prior: 0.12 },
  { id: "firstlast", label: "nomesobrenome", make: (p) => p.last ? `${p.first}${p.last}` : null, prior: 0.08 },
  { id: "first_last", label: "nome_sobrenome", make: (p) => p.last ? `${p.first}_${p.last}` : null, prior: 0.05 },
  { id: "f.last", label: "inicial.sobrenome", make: (p) => p.last ? `${p.first[0]}.${p.last}` : null, prior: 0.05 },
  { id: "first.l", label: "nome.inicial", make: (p) => p.last ? `${p.first}.${p.last[0]}` : null, prior: 0.03 },
  { id: "last.first", label: "sobrenome.nome", make: (p) => p.last ? `${p.last}.${p.first}` : null, prior: 0.03 },
];

/** Strings booleanas e links para execução manual. */
export function booleanQueries(o: { name?: string; company: string; domain: string; role?: string }) {
  const company = cleanCompany(o.company), domain = normalizeDomain(o.domain) || o.domain;
  const brand = q(company);
  const roleTerms = (o.role || "marketing OR jurídico OR legal OR \"mídia paga\" OR advogado")
    .split(/\s+OR\s+|,/i).map((r) => r.trim()).filter(Boolean).map((r) => (r.startsWith('"') ? r : q(r))).join(" OR ");
  const google: { id: string; label: string; query: string }[] = [];
  if (o.name) {
    google.push({ id: "li_nome", label: "Perfil no LinkedIn (nome + empresa)", query: `site:linkedin.com/in ${q(o.name)} (${brand} OR ${q(domain)})` });
    google.push({ id: "email_nome", label: "E-mail publicado com o nome", query: `${q(o.name)} ("@${domain}" OR ${q(domain)}) -site:linkedin.com` });
  } else {
    google.push({ id: "li_cargo", label: "Pessoas da empresa por cargo (LinkedIn)", query: `site:linkedin.com/in ${brand} (${roleTerms})` });
  }
  google.push({ id: "email_padrao", label: "E-mails públicos do domínio (padrão)", query: `"@${domain}" -site:${domain} (${brand} OR contato OR email)` });
  const liKeywords = o.name ? `${q(o.name)} AND ${brand}` : `${brand} AND (${roleTerms})`;
  return {
    google: google.map((g) => ({ ...g, url: `https://www.google.com/search?${new URLSearchParams({ q: g.query, hl: "pt-BR", gl: "br" })}` })),
    linkedin: { query: liKeywords, url: `https://www.linkedin.com/search/results/people/?${new URLSearchParams({ keywords: liKeywords, origin: "GLOBAL_SEARCH_HEADER" })}`, note: "Abrir logado no LinkedIn. A plataforma não acessa o LinkedIn." },
  };
}

const EMAIL_IN_TEXT = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const ROLE_LOCALS = /^(contato|contact|comercial|vendas|sac|atendimento|marketing|juridico|legal|rh|financeiro|suporte|info|noreply|no-reply|faleconosco|ouvidoria|privacidade|dpo|lgpd|imprensa)$/;

/** Interpreta resultados orgânicos: perfis do LinkedIn (só título/trecho) e e-mails do domínio citados publicamente. */
export function parseResults(json: any, domain: string) {
  const people: { name: string; headline: string; url: string; snippet: string }[] = [];
  const emails = new Map<string, { email: string; url: string; context: string }>();
  for (const r of json?.organic_results || []) {
    const link = String(r.link || ""), title = String(r.title || ""), snippet = String(r.snippet || "");
    if (/^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\//i.test(link)) {
      const [name, ...rest] = title.replace(/\s*\|\s*LinkedIn.*$/i, "").split(/\s+[-–|]\s+/);
      if (name && name.length < 80) people.push({ name: name.trim(), headline: rest.join(" – ").trim(), url: link.split("?")[0], snippet: snippet.slice(0, 300) });
    }
    for (const m of `${title} ${snippet}`.matchAll(EMAIL_IN_TEXT)) {
      const e = m[0].toLowerCase().replace(/\.$/, "");
      if (e.endsWith("@" + domain) && !emails.has(e)) emails.set(e, { email: e, url: link, context: snippet.slice(0, 200) });
    }
  }
  return { people, emails: [...emails.values()] };
}

/** Detecta o padrão do domínio cruzando e-mails conhecidos com nomes conhecidos. */
export function detectPattern(known: { email: string; name?: string | null }[], names: string[]) {
  const hits = new Map<string, { count: number; examples: string[] }>();
  for (const k of known) {
    const local = k.email.split("@")[0].toLowerCase();
    if (ROLE_LOCALS.test(local)) continue;
    const cands = (k.name ? [k.name] : names).map(nameParts).filter(Boolean) as { first: string; last: string }[];
    for (const p of cands) for (const pat of PATTERNS) if (pat.make(p) === local) {
      const h = hits.get(pat.id) || { count: 0, examples: [] };
      h.count++; if (h.examples.length < 3) h.examples.push(k.email);
      hits.set(pat.id, h);
    }
  }
  const best = [...hits.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  return best ? { id: best[0], label: PATTERNS.find((p) => p.id === best[0])!.label, ...best[1] } : null;
}

export async function mxCheck(domain: string, resolver: (d: string) => Promise<any[]> = (d) => dns.resolveMx(d)) {
  try {
    const mx = await resolver(domain);
    return mx?.length ? { status: "aceita_email", hosts: mx.sort((a: any, b: any) => a.priority - b.priority).slice(0, 3).map((m: any) => m.exchange) } : { status: "sem_mx", hosts: [] };
  } catch (e: any) {
    return { status: /ENOTFOUND|ENODATA|NXDOMAIN/i.test(e.code || e.message) ? "sem_mx" : "nao_verificado", hosts: [], error: e.code || e.message };
  }
}

/** Candidatos de e-mail para um nome, com confiança. Nunca "validado": no máximo "sugerido". */
export function emailCandidates(name: string, domain: string, ctx: { pattern?: ReturnType<typeof detectPattern>; publicEmails?: string[] } = {}) {
  const p = nameParts(name);
  if (!p) return [];
  const out = new Map<string, { email: string; pattern: string; confidence: number; basis: string }>();
  for (const pat of PATTERNS) {
    const local = pat.make(p); if (!local) continue;
    const email = `${local}@${domain}`;
    let confidence = pat.prior, basis = "frequência típica do padrão (sem evidência no domínio)";
    if (ctx.pattern?.id === pat.id) { confidence = Math.min(0.75, 0.45 + 0.1 * ctx.pattern.count); basis = `padrão ${pat.label} observado em ${ctx.pattern.count} e-mail(s) do domínio (${ctx.pattern.examples.join(", ")})`; }
    else if (ctx.pattern) confidence = pat.prior * 0.4;
    if (ctx.publicEmails?.includes(email)) { confidence = 0.85; basis = "e-mail citado publicamente junto à busca pelo nome"; }
    out.set(email, { email, pattern: pat.label, confidence: Math.round(confidence * 100) / 100, basis });
  }
  return [...out.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 6);
}

/** Executa a localização. `runSearch` aciona o SerpApi (consome cota); sem ele, só monta as buscas e usa dados internos. */
export async function findContact(user: any, advertiserId: number, o: { name?: string; role?: string; company?: string; domain?: string; runSearch?: boolean },
  deps: { fetchImpl?: Fetch; resolver?: (d: string) => Promise<any[]> } = {}) {
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [advertiserId]);
  if (!adv) throw new Error("Anunciante não encontrado");
  const domain = normalizeDomain(o.domain || adv.primary_domain);
  if (!domain) throw new Error("Informe o domínio de e-mail da empresa");
  const company = cleanCompany(o.company || adv.name || adv.legal_name || "");
  const name = (o.name || "").trim() || undefined;
  const queries = booleanQueries({ name, company, domain, role: o.role });

  const searches: any[] = [];
  let people: any[] = [], publicEmails: any[] = [];
  if (o.runSearch) {
    if (!process.env.SERPAPI_KEY) throw new Error("SERPAPI_KEY não configurada: use os links para busca manual.");
    const blocked = freeModeBlock("serpapi", "enrichment", queries.google.length);
    if (blocked) throw new Error(blocked);
    for (const g of queries.google) {
      const params = new URLSearchParams({ engine: "google", q: g.query, google_domain: "google.com.br", gl: "br", hl: "pt-br", num: "10", api_key: process.env.SERPAPI_KEY! });
      const r = await (deps.fetchImpl || fetch)(`https://serpapi.com/search.json?${params}`);
      const json: any = await r.json().catch(() => ({}));
      recordUsage("serpapi", "enrichment", r.ok && !json.error, String(advertiserId));
      if (!r.ok || (json.error && !/hasn't returned any results/i.test(json.error))) { searches.push({ id: g.id, error: json.error || `HTTP ${r.status}` }); continue; }
      delete json.search_parameters?.api_key;
      const ev = storeEvidence({ kind: "raw_json", data: JSON.stringify(json), mime: "application/json", status: "completa", note: `Busca booleana de contato (Google via SerpApi): ${g.query}` });
      const parsed = parseResults(json, domain);
      people.push(...parsed.people); publicEmails.push(...parsed.emails);
      searches.push({ id: g.id, query: g.query, results: (json.organic_results || []).length, evidenceId: ev.id });
    }
    people = [...new Map(people.map((p) => [p.url, p])).values()].slice(0, 20);
    publicEmails = [...new Map(publicEmails.map((e) => [e.email, e])).values()];
  }

  const internal = all<any>("SELECT name, email FROM advertiser_contacts WHERE email LIKE ? AND invalid=0 AND validation='validado'", [`%@${domain}`]);
  const known = [...internal, ...publicEmails.map((e) => ({ email: e.email, name: null }))];
  const pattern = detectPattern(known, [...(name ? [name] : []), ...people.map((p) => p.name)]);
  const mx = await mxCheck(domain, deps.resolver);
  const target = name || null;
  const candidates = target ? emailCandidates(target, domain, { pattern, publicEmails: publicEmails.map((e) => e.email) }) : [];
  const peopleWithEmail = people.map((p) => ({ ...p, suggestion: emailCandidates(p.name, domain, { pattern, publicEmails: publicEmails.map((e) => e.email) })[0] || null }));
  const roleEmails = publicEmails.filter((e) => ROLE_LOCALS.test(e.email.split("@")[0]));

  const result = { domain, company, name: target, queries, searches, people: peopleWithEmail, publicEmails, roleEmails, pattern, mx, candidates,
    warning: "E-mails deduzidos são SUGESTÕES: confirme com a própria pessoa ou com fonte oficial antes de validar. Nenhuma caixa de e-mail foi testada." };
  const id = insert("contact_lookups", { advertiser_id: advertiserId, user_id: user?.id ?? null, input: JSON.stringify({ name: target, role: o.role || null, company, domain, runSearch: !!o.runSearch }), result: JSON.stringify(result) });
  audit(user, "contato.busca_booleana", "advertiser", advertiserId, { lookupId: id, name: target, domain, executed: !!o.runSearch, searches: searches.length });
  return { lookupId: id, ...result };
}

/** Grava um contato sugerido (validação 'sugerido'): não vira destinatário até alguém validar. */
export function saveSuggestedContact(user: any, advertiserId: number, c: { name?: string; role?: string; area?: string; email: string; confidence?: number; basis?: string; profileUrl?: string; lookupId?: number }) {
  const email = String(c.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) throw new Error("E-mail inválido");
  if (get("SELECT 1 FROM advertiser_contacts WHERE advertiser_id=? AND email=?", [advertiserId, email])) throw new Error("Este e-mail já está cadastrado para o anunciante.");
  const source = [`Busca booleana${c.lookupId ? ` #${c.lookupId}` : ""} (${user?.name || "sistema"}, ${nowIso().slice(0, 10)})`, c.basis, c.profileUrl ? `perfil: ${c.profileUrl}` : null].filter(Boolean).join(" · ").slice(0, 500);
  const id = insert("advertiser_contacts", { advertiser_id: advertiserId, name: c.name || null, role: c.role || null, area: c.area || null, email, source, obtained_at: nowIso(), confidence: Math.min(0.85, Number(c.confidence) || 0.2), validation: "sugerido" });
  audit(user, "contato.sugerido", "advertiser_contact", id, { advertiserId, email, basis: c.basis });
  return { id };
}

export const lookupHistory = (advertiserId: number) =>
  all<any>("SELECT l.id, l.input, l.created_at, u.name user_name FROM contact_lookups l LEFT JOIN users u ON u.id=l.user_id WHERE advertiser_id=? ORDER BY l.id DESC LIMIT 20", [advertiserId])
    .map((r) => ({ ...r, input: JSON.parse(r.input) }));
