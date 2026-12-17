/** Auction Insights (Leilão) exportado da interface do Google Ads — dado OFICIAL da própria conta, sem custo.
 * A API do Google Ads não disponibiliza essas métricas publicamente (somente contas em allowlist), por isso o fluxo é
 * exportação manual/agendada por e-mail na interface → importação aqui. Mostra quem disputa os MESMOS leilões das
 * campanhas da marca; não informa termo comprado pelo concorrente nem localização. */
import { all, get, insert, run, tx } from "./db.ts";
import { sha256, normalizeDomain, rootDomain, audit, round } from "./util.ts";

const MONTHS: Record<string, number> = { jan: 1, fev: 2, feb: 2, mar: 3, abr: 4, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, set: 9, sep: 9, out: 10, oct: 10, nov: 11, dez: 12, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export function decodeCsv(buf: Buffer) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString("utf16le");
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}
function splitLine(line: string, d: string) {
  const out: string[] = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === d) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}
/** Datas em "1 de novembro de 2026", "01/11/2026", "Nov 1, 2026" ou ISO → AAAA-MM-DD. */
export function parseDates(text: string): string[] {
  const out: string[] = [];
  const t = norm(text);
  for (const m of t.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) out.push(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of t.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4})/g)) out.push(`${m[3]}-${pad(+m[2])}-${pad(+m[1])}`);
  for (const m of t.matchAll(/(\d{1,2}) de ([a-z]{3})[a-z]* de (\d{4})/g)) if (MONTHS[m[2]]) out.push(`${m[3]}-${pad(MONTHS[m[2]])}-${pad(+m[1])}`);
  for (const m of t.matchAll(/([a-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})/g)) if (MONTHS[m[1]]) out.push(`${m[3]}-${pad(MONTHS[m[1]])}-${pad(+m[2])}`);
  return out;
}
function pct(v: string) {
  const s = (v || "").trim();
  if (!s || s === "--" || s === "-") return { value: null as number | null, below: null as string | null };
  if (/^[<>]/.test(s)) return { value: null, below: s.replace(/\s+/g, "") };
  const n = Number(s.replace("%", "").replace(/\s/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return { value: Number.isFinite(n) ? round(n / 100, 4) : null, below: null };
}

const COLS: [string, RegExp][] = [
  ["domain", /dominio|display url|url de visualiza|url de exibi/],
  ["abs_top_rate", /absolut|abs\.? top/],
  ["impression_share", /parcela de impress|impr.*(share|parcela)|impression share/],
  ["overlap_rate", /sobreposi|overlap/],
  ["position_above_rate", /posicao acima|position above/],
  ["top_of_page_rate", /topo|parte superior|top of page/],
  ["outranking_share", /superac|outranking/],
];
const SEGMENTS = /^(campanha|campaign|grupo de anuncios|ad group|palavra-chave|keyword|dispositivo|device|dia|day|semana|week|mes|month|trimestre|quarter)$/;

export function parseAuctionCsv(text: string) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
  const hi = lines.findIndex((l) => /dominio|display url domain|url de visualiza/i.test(norm(l)));
  if (hi < 0) throw new Error("Cabeçalho não encontrado: exporte o relatório 'Informações do leilão' (Auction Insights) com a coluna de domínio.");
  const headerLine = lines[hi];
  const d = ["\t", ";", ","].sort((a, b) => headerLine.split(b).length - headerLine.split(a).length)[0];
  const header = splitLine(headerLine, d).map(norm);
  const idx: Record<string, number> = {};
  const used = new Set<number>();
  for (const [key, re] of COLS) { const i = header.findIndex((h, j) => !used.has(j) && re.test(h)); if (i >= 0) { idx[key] = i; used.add(i); } }
  if (idx.domain === undefined || idx.impression_share === undefined) throw new Error("Colunas obrigatórias ausentes: domínio e parcela de impressões.");
  const segIdx = header.map((h, i) => (SEGMENTS.test(h) ? i : -1)).filter((i) => i >= 0);
  const dayIdx = header.findIndex((h) => /^(dia|day)$/.test(h));
  const dates = parseDates(lines.slice(0, hi).join(" ")).sort();
  const rows: any[] = [];
  for (const l of lines.slice(hi + 1)) {
    const c = splitLine(l, d);
    const raw = c[idx.domain] || "";
    if (!raw || /^(total|totais)/i.test(norm(raw))) continue;
    const own = /^(voce|you)$/i.test(norm(raw));
    const domain = own ? null : normalizeDomain(raw);
    if (!own && !domain) continue;
    const row: any = { domain, is_own: own ? 1 : 0, segment: segIdx.map((i) => c[i]).filter(Boolean).join(" · ") || null, below: [] as string[] };
    for (const k of COLS.map((x) => x[0]).filter((k) => k !== "domain")) {
      if (idx[k] === undefined) { row[k] = null; continue; }
      const p = pct(c[idx[k]]); row[k] = p.value; if (p.below) row.below.push(`${k}:${p.below}`);
    }
    if (dayIdx >= 0) { const dd = parseDates(c[dayIdx] || "")[0]; if (dd) { row.period_start = dd; row.period_end = dd; } }
    rows.push(row);
  }
  return { rows, periodStart: dates[0] || null, periodEnd: dates[dates.length - 1] || null, delimiter: d === "\t" ? "tab" : d };
}

export function importAuctionInsights(user: any, o: { base64?: string; text?: string; filename?: string; periodStart?: string; periodEnd?: string; scope?: string }) {
  const buf = o.base64 ? Buffer.from(o.base64.replace(/^data:[^,]*,/, ""), "base64") : Buffer.from(o.text || "", "utf8");
  if (!buf.length) throw new Error("Arquivo vazio");
  const hash = sha256(buf);
  if (get("SELECT 1 FROM auction_imports WHERE sha256=?", [hash])) throw new Error("Este arquivo já foi importado.");
  const parsed = parseAuctionCsv(decodeCsv(buf));
  const ps = o.periodStart || parsed.periodStart, pe = o.periodEnd || parsed.periodEnd || ps;
  if (!ps && !parsed.rows.some((r) => r.period_start)) throw new Error("Período não identificado no arquivo: informe as datas de início e fim.");
  if (!parsed.rows.length) throw new Error("Nenhuma linha de concorrente encontrada.");
  const domains = all<any>("SELECT domain, advertiser_id FROM advertiser_domains");
  const advFor = (d: string | null) => d ? (domains.find((x) => x.domain === d) || domains.find((x) => x.domain === rootDomain(d)))?.advertiser_id ?? null : null;
  const importId = tx(() => {
    const id = insert("auction_imports", { user_id: user.id, filename: String(o.filename || "auction-insights.csv").slice(0, 200), sha256: hash, period_start: ps, period_end: pe, scope: String(o.scope || "").slice(0, 200) || null, rows: parsed.rows.length });
    for (const r of parsed.rows) insert("auction_insights", {
      import_id: id, period_start: r.period_start || ps, period_end: r.period_end || pe, segment: r.segment, domain: r.domain, is_own: r.is_own, advertiser_id: advFor(r.domain),
      impression_share: r.impression_share, overlap_rate: r.overlap_rate, position_above_rate: r.position_above_rate, top_of_page_rate: r.top_of_page_rate,
      abs_top_rate: r.abs_top_rate, outranking_share: r.outranking_share, below_threshold: r.below.length ? r.below.join(";") : null,
    });
    return id;
  });
  audit(user, "leilao.importar", "auction_import", importId, { sha256: hash, rows: parsed.rows.length, periodStart: ps, periodEnd: pe });
  return { importId, rows: parsed.rows.length, periodStart: ps, periodEnd: pe, competitors: new Set(parsed.rows.filter((r) => !r.is_own).map((r) => r.domain)).size, linked: parsed.rows.filter((r) => advFor(r.domain)).length };
}

const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null && x !== undefined); return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length, 4) : null; };
export function auctionSummary() {
  const imports = all<any>("SELECT i.*, u.name user_name FROM auction_imports i LEFT JOIN users u ON u.id=i.user_id ORDER BY i.id DESC");
  if (!imports.length) return { imports, latest: null, competitors: [], trend: [] };
  const latest = imports[0];
  const rows = all<any>(`SELECT ai.*, adv.name advertiser, adv.score, adv.score_level,
      (SELECT COUNT(*) FROM ads a WHERE a.advertiser_id=ai.advertiser_id AND a.observed_at>=date(ai.period_start) AND a.observed_at<date(ai.period_end,'+1 day')) observed_ads
      FROM auction_insights ai LEFT JOIN advertisers adv ON adv.id=ai.advertiser_id WHERE ai.import_id=?`, [latest.id]);
  const by = new Map<string, any[]>();
  for (const r of rows) { const k = r.is_own ? "__own" : r.domain; by.set(k, [...(by.get(k) || []), r]); }
  const competitors = [...by.entries()].map(([k, rs]) => ({
    domain: k === "__own" ? null : k, isOwn: k === "__own", advertiserId: rs[0].advertiser_id, advertiser: rs[0].advertiser, score: rs[0].score, scoreLevel: rs[0].score_level,
    observedAds: rs[0].observed_ads, segments: rs.length,
    impressionShare: avg(rs.map((r) => r.impression_share)), overlapRate: avg(rs.map((r) => r.overlap_rate)), positionAboveRate: avg(rs.map((r) => r.position_above_rate)),
    topOfPageRate: avg(rs.map((r) => r.top_of_page_rate)), absTopRate: avg(rs.map((r) => r.abs_top_rate)), outrankingShare: avg(rs.map((r) => r.outranking_share)),
    belowThreshold: rs.some((r) => r.below_threshold),
  })).sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || (b.overlapRate ?? -1) - (a.overlapRate ?? -1));
  const trend = all<any>(`SELECT period_end, domain, AVG(overlap_rate) overlap, AVG(impression_share) share, AVG(position_above_rate) above
    FROM auction_insights WHERE is_own=0 GROUP BY period_end, domain ORDER BY period_end`);
  return { imports, latest, competitors, trend };
}
