import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import PptxGenJS from "pptxgenjs";
import { all, get, J, update } from "./db.ts";
import { getSetting, nowIso, fmtBRL, fmtDateBR, toCsv, round, addDays } from "./util.ts";
import { kpis, rankAdvertisers, rankKeywords, geo, timeseries, explore, insights, byDimension, type Filters } from "./analytics.ts";
import { financialModel, allocate, interventions } from "./finance.ts";
import { KIND_LABEL, evidencePath, verifyEvidence } from "./evidence.ts";
import { CATEGORY_LABEL, PARTNER_STATUS } from "./classify.ts";
import { CASE_STATUS, COMM_KIND } from "./cases.ts";
import { recommendations } from "./score.ts";
import { sendMail, EMAIL_RE } from "./notify.ts";

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "assets", "fonts");
const pctf = (x: number) => `${(x * 100).toFixed(1)}%`;

type Table = { title: string; columns: { key: string; label: string; width?: number; fmt?: (v: any, r: any) => string }[]; rows: any[] };
type Section = { heading: string; text?: string[]; kpis?: { label: string; value: string; note?: string }[]; table?: Table; images?: { path: string; caption: string }[] };
type ReportModel = { title: string; subtitle: string; sections: Section[]; tables: Table[] };

export const REPORT_KINDS: Record<string, string> = {
  executivo: "Relatório executivo", financeiro: "Relatório financeiro", competitivo: "Inteligência competitiva", geografico: "Relatório geográfico",
  anunciante: "Relatório por anunciante", palavras: "Relatório por palavra-chave", canais: "Canais e parceiros", reincidencias: "Reincidências",
  acordos: "Acordos", comunicacoes: "Comunicações", cobertura: "Cobertura do monitoramento", dossie: "Dossiê de evidências (por anunciante)",
};

const advCols: Table["columns"] = [
  { key: "name", label: "Anunciante" }, { key: "domain", label: "Domínio" }, { key: "category", label: "Categoria", fmt: (v) => CATEGORY_LABEL[v] || v },
  { key: "incidence", label: "Incidência", fmt: pctf }, { key: "runs", label: "Consultas c/ aparição" }, { key: "ufs", label: "UFs" },
  { key: "above", label: "Acima da marca" }, { key: "score", label: "Score", fmt: (v) => (v ?? "—").toString() }, { key: "score_level", label: "Nível" },
];

export function buildModel(kind: string, f: Filters, opts: { advertiserId?: number } = {}): ReportModel {
  const period = `${new Date(f.from!).toLocaleDateString("pt-BR", { timeZone: "UTC" })} a ${new Date(f.to!).toLocaleDateString("pt-BR", { timeZone: "UTC" })}`;
  const k = kpis(f);
  const kpiBlock = [
    { label: "Consultas amostrais", value: k.runs.toLocaleString("pt-BR") }, { label: "Taxa de incidência", value: pctf(k.incidenceRate) },
    { label: "Share of Voice observado", value: pctf(k.shareOfVoice) }, { label: "Pressão competitiva", value: k.pressure.toFixed(2) },
    { label: "Anunciantes ativos", value: String(k.activeAdvertisers) }, { label: "Anunciantes críticos", value: String(k.criticalAdvertisers) },
  ];
  const base = { subtitle: `Período: ${period} · Gerado em ${fmtDateBR(nowIso())}` };
  if (kind === "dossie" || kind === "anunciante") return advertiserModel(kind, f, opts.advertiserId!, base.subtitle);
  if (kind === "executivo") {
    const fin = financialModel(f); const p = fin.scenarios[1];
    const ranking = rankAdvertisers(f, 10);
    const ins = insights(f, 7);
    const t: Table = { title: "Ranking de anunciantes", columns: advCols, rows: ranking };
    return { title: REPORT_KINDS.executivo, ...base, tables: [t, { title: "Palavras-chave", columns: kwCols, rows: rankKeywords(f, 15) }], sections: [
      { heading: "Indicadores principais", kpis: [...kpiBlock, { label: "Sobrecusto estimado", value: fmtBRL(p.extraSpend), note: `confiança ${fin.confidence}` }, { label: "Receita potencial em risco", value: fmtBRL(p.revenueAtRisk) }, { label: "Comunicações pendentes", value: String(k.pendingCommunications) }] },
      { heading: "Destaques do período", text: ins.items.slice(0, 6).map((i: any) => "• " + i.text).concat(ins.items.length ? [] : ["• Sem variações relevantes no período."]) },
      { heading: "Ranking de anunciantes", table: t },
      { heading: "Notas metodológicas", text: ["Métricas de incidência, pressão e share of voice são amostrais (consultas geolocalizadas) e não equivalem às métricas oficiais da conta Google Ads.", "Valores financeiros são estimativas com premissas configuráveis; ver Relatório financeiro."] },
    ] };
  }
  if (kind === "financeiro") {
    const fin = financialModel(f); const al = allocate(f, "advertiser"); const iv = interventions(f);
    const sc: Table = { title: "Cenários", columns: [{ key: "scenario", label: "Cenário" }, { key: "overCpc", label: "Sobrecusto/clique", fmt: (v) => fmtBRL(v) }, { key: "extraSpend", label: "Investimento adicional", fmt: fmtBRL }, { key: "lostClicks", label: "Cliques perdidos" }, { key: "leads", label: "Leads" }, { key: "mqls", label: "MQLs" }, { key: "sqls", label: "SQLs" }, { key: "opportunities", label: "Oportunidades" }, { key: "revenueAtRisk", label: "Receita em risco", fmt: fmtBRL }, { key: "arrAtRisk", label: "ARR em risco", fmt: fmtBRL }], rows: fin.scenarios };
    const at: Table = { title: "Alocação por anunciante", columns: [{ key: "label", label: "Anunciante" }, { key: "share", label: "Participação", fmt: pctf }, { key: "extraSpend", label: "Sobrecusto", fmt: fmtBRL }, { key: "revenueAtRisk", label: "Receita em risco", fmt: fmtBRL }], rows: al };
    return { title: REPORT_KINDS.financeiro, ...base, tables: [sc, at], sections: [
      { heading: "Dados oficiais (Google Ads)", kpis: [{ label: "Investimento", value: fmtBRL(fin.official.cost) }, { label: "Cliques", value: fin.official.clicks.toLocaleString("pt-BR") }, { label: "CPC médio", value: fmtBRL(fin.official.cpc) }, { label: "CTR", value: fin.official.ctr === null ? "—" : pctf(fin.official.ctr) }, { label: "Parcela de impressões", value: fin.official.impressionShare === null ? "—" : pctf(fin.official.impressionShare) }] },
      { heading: "Dados observados (amostra)", kpis: [{ label: "Consultas", value: String(fin.observed.runs) }, { label: "Pressão média", value: String(fin.observed.avgPressure) }, { label: "Taxa acima da marca", value: pctf(fin.observed.avgAboveRate) }, { label: "Dias com ambos os dados", value: String(fin.observed.daysWithBoth) }] },
      { heading: `Estimativas — método ${fin.method}, confiança ${fin.confidence}`, table: sc },
      { heading: "Economia após intervenções", kpis: [{ label: "Economia estimada", value: fmtBRL(iv.savings) }, { label: "Custo da plataforma", value: fmtBRL(iv.platformCost) }, { label: "ROI", value: iv.roi === null ? "—" : `${iv.roi}x` }] },
      { heading: "Alocação por anunciante (sem dupla contagem)", table: at },
      { heading: "Fórmulas", text: fin.formulas.map((x) => "• " + x) }, { heading: "Limitações", text: fin.limitations.map((x) => "• " + x) },
    ] };
  }
  if (kind === "competitivo") {
    const ins = insights(f, 7); const lib = explore(f, { limit: 40 }).rows;
    const t: Table = { title: "Observações recentes", columns: [{ key: "observed_at", label: "Data", fmt: (v) => fmtDateBR(v) }, { key: "advertiser", label: "Anunciante" }, { key: "term", label: "Termo" }, { key: "uf", label: "UF" }, { key: "device", label: "Disp." }, { key: "title", label: "Título" }], rows: lib };
    return { title: REPORT_KINDS.competitivo, ...base, tables: [t], sections: [{ heading: "Insights", text: [`Comparação ${ins.period} vs. ${ins.basePeriod}`, ...ins.items.map((i: any) => "• " + i.text), ins.note] }, { heading: "Anúncios observados", table: t }] };
  }
  if (kind === "geografico") {
    const g = geo(f, "uf"); const m = geo(f, "municipio").filter((x) => x.runs >= 3).slice(0, 40);
    const t1: Table = { title: "Por estado", columns: [{ key: "key", label: "UF" }, { key: "name", label: "Estado" }, { key: "runs", label: "Consultas" }, { key: "incidence", label: "Incidência", fmt: pctf }, { key: "advertisers", label: "Anunciantes" }], rows: g };
    const t2: Table = { title: "Municípios mais vulneráveis", columns: [{ key: "name", label: "Município" }, { key: "uf", label: "UF" }, { key: "runs", label: "Consultas" }, { key: "incidence", label: "Incidência", fmt: pctf }], rows: m };
    return { title: REPORT_KINDS.geografico, ...base, tables: [t1, t2], sections: [{ heading: "Por estado", table: t1 }, { heading: "Municípios (mín. 3 consultas)", table: t2 }] };
  }
  if (kind === "palavras") { const t: Table = { title: "Palavras-chave", columns: kwCols, rows: rankKeywords(f, 200) }; return { title: REPORT_KINDS.palavras, ...base, tables: [t], sections: [{ heading: "Pressão por termo", table: t }] }; }
  if (kind === "canais") {
    const ps = byDimension(f, "partner_status");
    const partners = all<any>("SELECT * FROM partners");
    const t1: Table = { title: "Ocorrências por classificação", columns: [{ key: "k", label: "Classificação", fmt: (v) => PARTNER_STATUS[v]?.label || v }, { key: "occurrences", label: "Ocorrências" }, { key: "advertisers", label: "Anunciantes" }], rows: ps };
    const t2: Table = { title: "Parceiros cadastrados", columns: [{ key: "name", label: "Parceiro" }, { key: "domains", label: "Domínios", fmt: (v) => J<string[]>(v, []).join(", ") }, { key: "territories", label: "Territórios", fmt: (v) => J<string[]>(v, []).join(", ") || "Todos" }, { key: "valid_to", label: "Vigência até" }, { key: "status", label: "Status" }], rows: partners };
    return { title: REPORT_KINDS.canais, ...base, tables: [t1, t2], sections: [{ heading: "Classificação automática", table: t1 }, { heading: "Parceiros", table: t2 }] };
  }
  if (kind === "reincidencias" || kind === "acordos" || kind === "comunicacoes") {
    const rows = kind === "reincidencias" ? all<any>("SELECT c.id, adv.name, c.opened_at, c.status, c.last_occurrence_at FROM cases c JOIN advertisers adv ON adv.id=c.advertiser_id WHERE c.recurrence=1 ORDER BY c.opened_at DESC")
      : kind === "acordos" ? all<any>("SELECT ag.id, adv.name, ag.signed_at, ag.deadline, ag.status, ag.keywords FROM agreements ag JOIN advertisers adv ON adv.id=ag.advertiser_id ORDER BY ag.signed_at DESC")
      : all<any>("SELECT cm.id, adv.name, cm.kind, cm.status, cm.created_at, cm.sent_at, u.name approver FROM communications cm JOIN advertisers adv ON adv.id=cm.advertiser_id LEFT JOIN users u ON u.id=cm.approved_by ORDER BY cm.created_at DESC");
    const cols: Table["columns"] = kind === "reincidencias" ? [{ key: "id", label: "Caso" }, { key: "name", label: "Anunciante" }, { key: "opened_at", label: "Abertura", fmt: (v) => fmtDateBR(v) }, { key: "status", label: "Status", fmt: (v) => CASE_STATUS[v] || v }, { key: "last_occurrence_at", label: "Última ocorrência", fmt: (v) => fmtDateBR(v) }]
      : kind === "acordos" ? [{ key: "id", label: "Acordo" }, { key: "name", label: "Anunciante" }, { key: "signed_at", label: "Data", fmt: (v) => fmtDateBR(v) }, { key: "deadline", label: "Prazo" }, { key: "status", label: "Status" }, { key: "keywords", label: "Palavras", fmt: (v) => J<string[]>(v, []).join(", ") }]
      : [{ key: "id", label: "#" }, { key: "name", label: "Anunciante" }, { key: "kind", label: "Tipo", fmt: (v) => COMM_KIND[v]?.label || v }, { key: "status", label: "Status" }, { key: "created_at", label: "Criada", fmt: (v) => fmtDateBR(v) }, { key: "sent_at", label: "Enviada", fmt: (v) => fmtDateBR(v) }, { key: "approver", label: "Aprovador" }];
    const t: Table = { title: REPORT_KINDS[kind], columns: cols, rows };
    return { title: REPORT_KINDS[kind], ...base, tables: [t], sections: [{ heading: REPORT_KINDS[kind], table: t }] };
  }
  // cobertura
  const ts = timeseries(f);
  const t: Table = { title: "Consultas por dia", columns: [{ key: "date", label: "Data" }, { key: "runs", label: "Consultas" }, { key: "occurrences", label: "Ocorrências" }, { key: "incidence", label: "Incidência", fmt: pctf }], rows: ts };
  const st = all<any>("SELECT provider, status, COUNT(*) n FROM serp_runs WHERE scheduled_for>=? GROUP BY provider, status", [f.from]);
  return { title: REPORT_KINDS.cobertura, ...base, tables: [t, { title: "Status por fornecedor", columns: [{ key: "provider", label: "Fornecedor" }, { key: "status", label: "Status" }, { key: "n", label: "Consultas" }], rows: st }], sections: [
    { heading: "Cobertura", kpis: [{ label: "Consultas concluídas", value: String(k.runs) }, { label: "Municípios amostrados", value: String(k.municipalitiesSampled) }, { label: "Custo de coleta (USD)", value: String(k.collectionCostUsd) }], text: ["Cobertura municipal = municípios com ao menos uma consulta concluída. Diversidade de localização e volume de consultas são reportados separadamente; não representam cobertura integral de todos os usuários ou IPs."] },
    { heading: "Série diária", table: t },
  ] };
}
const kwCols: Table["columns"] = [{ key: "term", label: "Termo" }, { key: "runs", label: "Consultas" }, { key: "pressure", label: "Pressão", fmt: (v) => v.toFixed(2) }, { key: "incidence", label: "Incidência", fmt: pctf }, { key: "advertisers", label: "Anunciantes" }, { key: "brandPresence", label: "Presença da marca", fmt: pctf }];

function advertiserModel(kind: string, f: Filters, id: number, subtitle: string): ReportModel {
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [id]);
  if (!adv) throw new Error("Anunciante não encontrado");
  const ff = { ...f, advertiserIds: [id] };
  const facts = all<any>("SELECT * FROM advertiser_facts WHERE advertiser_id=? ORDER BY field", [id]);
  const obs = explore(ff, { limit: 500 }).rows;
  const bd = J<any>(adv.score_breakdown, {});
  const cases = all<any>("SELECT * FROM cases WHERE advertiser_id=? ORDER BY opened_at", [id]);
  const comms = all<any>("SELECT cm.*, u.name approver FROM communications cm LEFT JOIN users u ON u.id=cm.approved_by WHERE cm.advertiser_id=? ORDER BY cm.created_at", [id]);
  const agreements = all<any>("SELECT * FROM agreements WHERE advertiser_id=?", [id]);
  const al = allocate(f, "advertiser").find((a) => a.key === id);
  const evs = all<any>(`SELECT DISTINCT e.* FROM evidence e JOIN ads a ON a.run_id=e.run_id WHERE a.advertiser_id=? AND e.kind IN ('screenshot_page','screenshot_ad','html_render','raw_json') AND e.captured_at BETWEEN ? AND ? ORDER BY e.captured_at DESC LIMIT 60`, [id, f.from + (f.from!.length <= 10 ? "T00:00:00Z" : ""), f.to + (f.to!.length <= 10 ? "T23:59:59Z" : "")]);
  const byUf = all<any>(`SELECT uf, COUNT(*) n FROM ads WHERE advertiser_id=? AND is_own=0 GROUP BY uf ORDER BY n DESC`, [id]);
  const byHour = all<any>(`SELECT local_hour h, COUNT(*) n FROM ads WHERE advertiser_id=? AND is_own=0 GROUP BY h ORDER BY h`, [id]);
  const images = kind === "dossie" ? evs.filter((e) => e.mime === "image/png" || e.mime === "image/jpeg").slice(0, 8).map((e) => ({ path: evidencePath(e), caption: `${e.uid} · ${KIND_LABEL[e.kind]} · ${fmtDateBR(e.captured_at)} · SHA-256 ${e.sha256}` })) : [];
  const synthetic = evs.filter((e) => e.synthetic).length;
  const integrity = evs.slice(0, 60).map((e) => { const v = verifyEvidence(e.id); return { uid: e.uid, kind: KIND_LABEL[e.kind], captured: fmtDateBR(e.captured_at), sha: e.sha256, ok: v?.ok ? "Íntegro" : "FALHA", status: e.status, tsa: e.tsa_status }; });
  const tObs: Table = { title: "Linha do tempo de ocorrências", columns: [{ key: "observed_at", label: "Data/hora (UTC-3)", fmt: (v) => fmtDateBR(v) }, { key: "term", label: "Termo" }, { key: "municipality", label: "Município", fmt: (v, r) => `${v}/${r.uf}` }, { key: "device", label: "Disp." }, { key: "position", label: "Pos." }, { key: "above_brand", label: "Acima", fmt: (v) => (v ? "Sim" : "Não") }, { key: "title", label: "Título do anúncio" }], rows: obs };
  const tInt: Table = { title: "Integridade das evidências", columns: [{ key: "uid", label: "Evidência" }, { key: "kind", label: "Tipo" }, { key: "captured", label: "Captura" }, { key: "status", label: "Status" }, { key: "ok", label: "Verificação" }, { key: "tsa", label: "Carimbo" }, { key: "sha", label: "SHA-256" }], rows: integrity };
  const tFacts: Table = { title: "Dados cadastrais", columns: [{ key: "field", label: "Campo" }, { key: "value", label: "Valor" }, { key: "source", label: "Fonte" }, { key: "obtained_at", label: "Obtido em", fmt: (v) => fmtDateBR(v) }, { key: "confidence", label: "Confiança", fmt: (v) => `${Math.round((v || 0) * 100)}%` }, { key: "validation", label: "Validação" }], rows: facts };
  const tComms: Table = { title: "Comunicações", columns: [{ key: "id", label: "#" }, { key: "kind", label: "Tipo", fmt: (v) => COMM_KIND[v]?.label || v }, { key: "status", label: "Status" }, { key: "approver", label: "Aprovado por" }, { key: "approved_at", label: "Aprovação", fmt: (v) => fmtDateBR(v) }, { key: "sent_at", label: "Envio", fmt: (v) => fmtDateBR(v) }], rows: comms };
  return {
    title: `${kind === "dossie" ? "Dossiê de evidências" : "Relatório do anunciante"} — ${adv.name}`, subtitle,
    tables: [tObs, tInt, tFacts, tComms],
    sections: [
      { heading: "Identificação", kpis: [{ label: "Nome comercial", value: adv.name }, { label: "Razão social", value: adv.legal_name || "—" }, { label: "CNPJ", value: adv.cnpj || "—" }, { label: "Domínio", value: adv.primary_domain || "—" }, { label: "Categoria", value: CATEGORY_LABEL[adv.category] || adv.category }, { label: "Primeira/última aparição", value: `${fmtDateBR(adv.first_seen)} / ${fmtDateBR(adv.last_seen)}` }] },
      { heading: "Resumo executivo", text: [
        `${obs.length} ocorrência(s) no período, em ${byUf.length} UF(s). Brand Impact Score ${adv.score ?? "—"} (${adv.score_level || "—"}), confiança ${adv.score_confidence ? Math.round(adv.score_confidence * 100) + "%" : "—"}.`,
        bd.justification || "", al ? `Participação estimada no impacto: ${pctf(al.share)} — sobrecusto ${fmtBRL(al.extraSpend)}, receita em risco ${fmtBRL(al.revenueAtRisk)} (estimativas).` : "Sem estimativa financeira disponível.",
        ...recommendations(adv).map((r) => "Recomendação: " + r),
        ...(synthetic ? [`ATENÇÃO: ${synthetic} evidência(s) são SINTÉTICAS (modo demonstração) e não possuem valor probatório.`] : []),
      ] },
      { heading: "Brand Impact Score — composição", table: { title: "Composição", columns: [{ key: "label", label: "Critério" }, { key: "weight", label: "Peso" }, { key: "effectiveWeight", label: "Peso efetivo" }, { key: "value", label: "Valor (0–1)", fmt: (v) => (v === null ? "sem dados" : String(v)) }, { key: "points", label: "Pontos" }], rows: bd.breakdown || [] } },
      { heading: "Distribuição geográfica e temporal", text: [`Por UF: ${byUf.map((u) => `${u.uf} (${u.n})`).join(", ") || "—"}`, `Por hora local: ${byHour.map((h) => `${h.h}h (${h.n})`).join(", ") || "—"}`] },
      { heading: "Dados cadastrais (com fonte e confiança)", table: tFacts },
      { heading: "Linha do tempo", table: { ...tObs, rows: obs.slice(0, 80) } },
      ...(images.length ? [{ heading: "Evidências visuais", images }] : []),
      { heading: "Integridade dos arquivos", text: ["Cada arquivo é armazenado somente-leitura com hash SHA-256 e encadeamento (hash da evidência anterior). A verificação abaixo recalcula o hash do arquivo neste momento."], table: tInt },
      { heading: "Casos, comunicações, acordos e reincidências", text: [
        ...cases.map((c) => `Caso #${c.id}: ${CASE_STATUS[c.status] || c.status}${c.recurrence ? " (reincidência)" : ""}, aberto em ${fmtDateBR(c.opened_at)}`),
        ...agreements.map((a) => `Acordo #${a.id} de ${fmtDateBR(a.signed_at)} — ${a.status}; compromissos: ${a.commitments || "—"}`),
      ], table: tComms },
      { heading: "Ressalvas", text: ["A exibição de um anúncio para um termo não comprova, isoladamente, que o anunciante contratou aquela palavra-chave (pode decorrer de correspondência ampla ou termos relacionados).", "Classificações automáticas são indicativas; enquadramento jurídico depende de avaliação humana."] },
    ],
  };
}

// ------------------------------------------------------------------ Renderizadores
export async function renderPdf(m: ReportModel): Promise<Buffer> {
  const branding = getSetting("branding");
  const doc = new PDFDocument({ size: "A4", margin: 48, bufferPages: true, info: { Title: m.title, Author: branding.productName } });
  doc.registerFont("R", path.join(FONT_DIR, "DejaVuSans.ttf"));
  doc.registerFont("B", path.join(FONT_DIR, "DejaVuSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const W = doc.page.width - 96;
  const color = branding.primary || "#2F5BEA";
  doc.rect(0, 0, doc.page.width, 110).fill(color);
  doc.fill("#fff").font("B").fontSize(20).text(m.title, 48, 36, { width: W });
  doc.font("R").fontSize(10).text(`${branding.company} · ${m.subtitle}`, 48, 76, { width: W });
  doc.fill("#111").moveDown(3);
  doc.y = 130;
  const ensure = (h: number) => { if (doc.y + h > doc.page.height - 60) doc.addPage(); };
  for (const s of m.sections) {
    ensure(60);
    doc.font("B").fontSize(13).fill(color).text(s.heading, 48, doc.y, { width: W }).moveDown(0.4).fill("#111");
    if (s.kpis) {
      const cols = 3, cw = W / cols;
      s.kpis.forEach((k, i) => {
        if (i % cols === 0) { ensure(48); }
        const x = 48 + (i % cols) * cw, y = doc.y;
        doc.roundedRect(x, y, cw - 8, 42, 4).fill("#F3F5FA");
        doc.fill("#5b6478").font("R").fontSize(7.5).text(k.label.toUpperCase(), x + 8, y + 6, { width: cw - 20 });
        doc.fill("#111").font("B").fontSize(11).text(k.value + (k.note ? `  (${k.note})` : ""), x + 8, y + 20, { width: cw - 20, height: 16, ellipsis: true });
        if (i % cols === cols - 1 || i === s.kpis!.length - 1) doc.y = y + 50;
        else doc.y = y;
      });
    }
    for (const t of s.text || []) { if (!t) continue; ensure(30); doc.font("R").fontSize(9.5).fill("#222").text(t, 48, doc.y, { width: W }).moveDown(0.3); }
    if (s.table) drawTable(doc, s.table, W, ensure);
    for (const img of s.images || []) {
      ensure(300);
      try { doc.image(img.path, 48, doc.y, { fit: [W, 280] }); doc.y += 285; } catch { doc.font("R").fontSize(8).text("[imagem indisponível]"); }
      doc.font("R").fontSize(7).fill("#555").text(img.caption, 48, doc.y, { width: W }).moveDown(0.6).fill("#111");
    }
    doc.moveDown(0.8);
  }
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font("R").fontSize(7).fill("#888").text(`${branding.reportFooter} · Página ${i + 1} de ${range.count}`, 48, doc.page.height - 36, { width: W, align: "center", lineBreak: false });
  }
  doc.end();
  return done;
}

function drawTable(doc: PDFKit.PDFDocument, t: Table, W: number, ensure: (h: number) => void) {
  const cols = t.columns.slice(0, 8);
  const cw = W / cols.length;
  const header = () => {
    ensure(24);
    const y = doc.y;
    doc.rect(48, y, W, 16).fill("#E8ECF5");
    cols.forEach((c, i) => doc.fill("#333").font("B").fontSize(7).text(c.label, 50 + i * cw, y + 4, { width: cw - 4, height: 10, ellipsis: true }));
    doc.y = y + 18;
  };
  header();
  const rows = t.rows.slice(0, 300);
  if (!rows.length) { doc.font("R").fontSize(8).fill("#666").text("Sem registros no período.", 50, doc.y).moveDown(0.5); return; }
  rows.forEach((r, ri) => {
    if (doc.y + 14 > doc.page.height - 60) { doc.addPage(); header(); }
    const y = doc.y;
    if (ri % 2) doc.rect(48, y - 1, W, 13).fill("#FAFBFD");
    cols.forEach((c, i) => { const v = c.fmt ? c.fmt(r[c.key], r) : r[c.key]; doc.fill("#222").font("R").fontSize(7).text(v === null || v === undefined ? "—" : String(v), 50 + i * cw, y + 1, { width: cw - 4, height: 10, ellipsis: true, lineBreak: false }); });
    doc.y = y + 13;
  });
  if (t.rows.length > rows.length) doc.font("R").fontSize(7).fill("#666").text(`… ${t.rows.length - rows.length} linhas adicionais na exportação Excel/CSV.`, 50, doc.y);
  doc.moveDown(0.5);
}

export async function renderXlsx(m: ReportModel): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = getSetting("branding").productName;
  const info = wb.addWorksheet("Resumo");
  info.addRow([m.title]).font = { bold: true, size: 14 };
  info.addRow([m.subtitle]);
  for (const s of m.sections) {
    info.addRow([]); info.addRow([s.heading]).font = { bold: true };
    for (const k of s.kpis || []) info.addRow([k.label, k.value, k.note || ""]);
    for (const t of s.text || []) info.addRow([t]);
  }
  info.getColumn(1).width = 50; info.getColumn(2).width = 30;
  const used = new Set<string>();
  for (const t of m.tables) {
    let name = t.title.replace(/[\\/?*[\]:]/g, "").slice(0, 28) || "Dados";
    while (used.has(name)) name = name.slice(0, 26) + "_" + used.size;
    used.add(name);
    const ws = wb.addWorksheet(name);
    ws.columns = t.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.min(60, c.label.length + 6)) }));
    for (const r of t.rows) ws.addRow(Object.fromEntries(t.columns.map((c) => [c.key, c.fmt && typeof r[c.key] !== "number" ? c.fmt(r[c.key], r) : r[c.key]])));
    ws.getRow(1).font = { bold: true }; ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columns.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function renderCsv(m: ReportModel) {
  const t = m.tables[0];
  return Buffer.from(toCsv(t.rows.map((r) => Object.fromEntries(t.columns.map((c) => [c.key, c.fmt ? c.fmt(r[c.key], r) : r[c.key]]))), t.columns));
}

export async function renderPptx(m: ReportModel): Promise<Buffer> {
  const branding = getSetting("branding");
  const color = (branding.primary || "#2F5BEA").replace("#", "");
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  const s0 = p.addSlide();
  s0.background = { color };
  s0.addText(m.title, { x: 0.6, y: 2.4, w: 12, h: 1, fontSize: 36, bold: true, color: "FFFFFF", fontFace: "Arial" });
  s0.addText(`${branding.company} · ${m.subtitle}`, { x: 0.6, y: 3.5, w: 12, h: 0.5, fontSize: 14, color: "FFFFFF" });
  for (const s of m.sections) {
    if (!s.kpis && !s.table && !s.text?.length) continue;
    const sl = p.addSlide();
    sl.addText(s.heading, { x: 0.5, y: 0.3, w: 12.3, h: 0.6, fontSize: 22, bold: true, color });
    let y = 1.1;
    if (s.kpis) {
      s.kpis.slice(0, 9).forEach((k, i) => {
        const x = 0.5 + (i % 3) * 4.15, yy = y + Math.floor(i / 3) * 1.2;
        sl.addShape(p.ShapeType.roundRect, { x, y: yy, w: 4, h: 1.05, fill: { color: "F3F5FA" }, line: { color: "F3F5FA" }, rectRadius: 0.08 });
        sl.addText(k.label.toUpperCase(), { x: x + 0.15, y: yy + 0.08, w: 3.7, h: 0.3, fontSize: 9, color: "5B6478" });
        sl.addText(k.value, { x: x + 0.15, y: yy + 0.4, w: 3.7, h: 0.5, fontSize: 18, bold: true, color: "111111" });
      });
      y += Math.ceil(Math.min(9, s.kpis.length) / 3) * 1.2 + 0.2;
    }
    if (s.text?.length && y < 6) { sl.addText(s.text.filter(Boolean).slice(0, 8).join("\n"), { x: 0.5, y, w: 12.3, h: Math.min(3, 6.8 - y), fontSize: 12, color: "333333", valign: "top" }); y += 3; }
    if (s.table && y < 6.2) {
      const cols = s.table.columns.slice(0, 7);
      const rows = [cols.map((c) => ({ text: c.label, options: { bold: true, fill: { color: "E8ECF5" } } })), ...s.table.rows.slice(0, 12).map((r) => cols.map((c) => ({ text: String((c.fmt ? c.fmt(r[c.key], r) : r[c.key]) ?? "—").slice(0, 60) })))];
      sl.addTable(rows as any, { x: 0.5, y, w: 12.3, fontSize: 9, border: { type: "solid", color: "DDDDDD", pt: 0.5 } });
    }
  }
  return (await p.write({ outputType: "nodebuffer" })) as Buffer;
}

export async function buildReport(kind: string, format: string, f: Filters, opts: { advertiserId?: number } = {}) {
  const m = buildModel(kind, f, opts);
  const stamp = nowIso().slice(0, 10);
  const base = `${kind}-${stamp}`;
  if (format === "pdf") return { filename: `${base}.pdf`, mime: "application/pdf", data: await renderPdf(m) };
  if (format === "xlsx") return { filename: `${base}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: await renderXlsx(m) };
  if (format === "pptx") return { filename: `${base}.pptx`, mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", data: await renderPptx(m) };
  return { filename: `${base}.csv`, mime: "text/csv; charset=utf-8", data: renderCsv(m) };
}

export async function runScheduledReports() {
  const due = all<any>("SELECT * FROM report_schedules WHERE enabled=1 AND (next_at IS NULL OR next_at<=?)", [nowIso()]);
  const allowed: string[] = getSetting("delivery").authorizedRecipientDomains || [];
  const userEmails = new Set(all<any>("SELECT email FROM users WHERE active=1").map((u) => u.email));
  for (const s of due) {
    const days = s.frequency === "diario" ? 1 : s.frequency === "semanal" ? 7 : 30;
    const recipients = J<string[]>(s.recipients, []).filter((r) => EMAIL_RE.test(r) && (userEmails.has(r) || allowed.some((d) => r.endsWith("@" + d))));
    try {
      const f: Filters = { ...J(s.filters, {}), from: addDays(nowIso(), -days).slice(0, 10), to: nowIso().slice(0, 10), includeDemo: false };
      const rep = await buildReport(s.kind, s.format, f, J(s.filters, {}));
      if (recipients.length) await sendMail({ to: recipients, subject: `[Atalaia] ${REPORT_KINDS[s.kind]} — ${fmtDateBR(nowIso()).split(" ")[0]}`, text: `Segue o ${REPORT_KINDS[s.kind].toLowerCase()} do período.`, attachments: [{ filename: rep.filename, content: rep.data }] });
    } catch (e) { console.error("report", e); }
    update("report_schedules", s.id, { last_sent: nowIso(), next_at: addDays(nowIso(), days) });
  }
  return due.length;
}
void round; void fs;
