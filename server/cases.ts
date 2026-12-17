import { all, get, insert, update, J } from "./db.ts";
import { nowIso, now, addDays, sha256, getSetting, audit, fmtDateBR, fmtBRL } from "./util.ts";
import { raiseAlert, sendMail, EMAIL_RE, deliveryMode } from "./notify.ts";
import { evidencePath, KIND_LABEL } from "./evidence.ts";

export const COMM_KIND: Record<string, { label: string; stage: number; legal: boolean }> = {
  amigavel: { label: "Comunicação amigável", stage: 1, legal: false },
  lembrete: { label: "Lembrete cordial", stage: 2, legal: false },
  extrajudicial: { label: "Notificação extrajudicial", stage: 3, legal: true },
  reincidencia: { label: "Notificação extrajudicial por reincidência", stage: 4, legal: true },
  confirmacao: { label: "Confirmação de recebimento", stage: 0, legal: false },
  encerramento: { label: "Encerramento de ocorrência", stage: 9, legal: false },
};
export const CASE_STATUS: Record<string, string> = {
  aberto: "Aberto", em_cadencia: "Em cadência", respondido: "Respondido", negociacao: "Em negociação", possivel_regularizacao: "Possível regularização",
  pausado: "Pausado", juridico: "Com o Jurídico", resolvido: "Resolvido", arquivado: "Arquivado",
};
const OPEN = "('aberto','em_cadencia','respondido','negociacao','possivel_regularizacao','pausado','juridico')";
const PENDING = "('pendente','revisao_juridica','bloqueado_modelo','revalidacao')";

export const legalBlocks = (body: string) => (body.match(/\[\[JURIDICO\]\][\s\S]*?\[\[\/JURIDICO\]\]/g) || []).join("\n");
export const stripMarkers = (body: string) => body.replace(/\[\[\/?JURIDICO\]\]/g, "");
const contentHash = (c: { subject: string; body: string; recipients: any; cc?: any; attachments?: any }) =>
  sha256(JSON.stringify([c.subject, c.body, c.recipients, c.cc || [], c.attachments || []]));

export function caseEvent(caseId: number, kind: string, user: any, details: any = {}) {
  insert("case_events", { case_id: caseId, at: nowIso(), kind, user_id: user?.id ?? null, details: JSON.stringify(details) });
}

/** Ponto de entrada a cada nova ocorrência relevante de um anunciante. */
export function onOccurrence(advertiserId: number, adId: number) {
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [advertiserId]);
  if (!adv || adv.category === "anunciante_irrelevante") return;
  const ad = get<any>("SELECT * FROM ads WHERE id=?", [adId]);
  const open = get<any>(`SELECT * FROM cases WHERE advertiser_id=? AND status IN ${OPEN} ORDER BY id DESC LIMIT 1`, [advertiserId]);
  if (open) {
    update("cases", open.id, { last_occurrence_at: ad.observed_at });
    if (open.status === "possivel_regularizacao") {
      update("cases", open.id, { status: "em_cadencia", pause_reason: null });
      caseEvent(open.id, "ocorrencia_retomada", null, { adId, note: "Nova aparição após indício de regularização" });
    }
    return open.id;
  }
  const prior = get<any>("SELECT * FROM cases WHERE advertiser_id=? AND status IN ('resolvido','arquivado') ORDER BY id DESC LIMIT 1", [advertiserId]);
  const agreement = get<any>("SELECT * FROM agreements WHERE advertiser_id=? AND status IN ('ativo','possivel_descumprimento') ORDER BY id DESC LIMIT 1", [advertiserId]);
  const recurrence = !!(prior || agreement);
  const caseId = insert("cases", { advertiser_id: advertiserId, status: "aberto", recurrence: recurrence ? 1 : 0, opened_at: nowIso(), last_occurrence_at: ad.observed_at, agreement_id: agreement?.id });
  caseEvent(caseId, "caso_aberto", null, { adId, recurrence, priorCase: prior?.id, agreement: agreement?.id });
  if (agreement) {
    const log = J<any[]>(agreement.negotiation_log, []);
    log.push({ at: nowIso(), event: "possivel_descumprimento", adId, term: ad.term, uf: ad.uf });
    update("agreements", agreement.id, { status: "possivel_descumprimento", negotiation_log: JSON.stringify(log) });
    raiseAlert({ type: "descumprimento_acordo", severity: "critica", title: `Possível descumprimento de acordo: ${adv.name}`, body: `Nova aparição para "${ad.term}" em ${ad.uf} após acordo de ${fmtDateBR(agreement.signed_at)}.`, refType: "case", refId: caseId });
  }
  if (recurrence) raiseAlert({ type: "reincidencia", severity: "alta", title: `Reincidência: ${adv.name}`, body: `Anunciante voltou a aparecer para "${ad.term}". Histórico e acordos recuperados no caso #${caseId}.`, refType: "case", refId: caseId });
  createCommunication(caseId, recurrence ? "reincidencia" : "amigavel", null);
  return caseId;
}

function renderTemplate(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
}

export function caseVars(caseId: number) {
  const c = get<any>("SELECT * FROM cases WHERE id=?", [caseId]);
  const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [c.advertiser_id]);
  const brand = get<any>("SELECT * FROM brands ORDER BY id LIMIT 1");
  const branding = getSetting("branding");
  const ads = all<any>(`SELECT a.*, m.name mun FROM ads a LEFT JOIN municipalities m ON m.ibge=a.ibge WHERE a.advertiser_id=? AND a.is_own=0 ORDER BY a.observed_at DESC LIMIT 200`, [c.advertiser_id]);
  const evs = all<any>(`SELECT e.* FROM evidence e JOIN serp_runs r ON r.id=e.run_id JOIN ads a ON a.run_id=r.id
    WHERE a.advertiser_id=? AND e.kind IN ('screenshot_page','screenshot_ad','html_render') GROUP BY e.id ORDER BY e.captured_at DESC LIMIT 5`, [c.advertiser_id]);
  const agreement = c.agreement_id ? get<any>("SELECT * FROM agreements WHERE id=?", [c.agreement_id]) : null;
  const terms = [...new Set(ads.map((a) => a.term))].slice(0, 6);
  const places = [...new Set(ads.map((a) => `${a.mun}/${a.uf}`))].slice(0, 6);
  return {
    vars: {
      anunciante: adv.legal_name || adv.name, nome_comercial: adv.name, cnpj: adv.cnpj || "—", dominio: adv.primary_domain || "—",
      empresa: branding.company, marca: brand?.name || branding.company, termos: terms.map((t) => `"${t}"`).join(", "),
      municipios: places.join(", "), data_primeira: fmtDateBR(ads[ads.length - 1]?.observed_at), data_ultima: fmtDateBR(ads[0]?.observed_at),
      qtd_ocorrencias: String(ads.length), qtd_evidencias: String(evs.length),
      lista_evidencias: evs.map((e) => `• ${e.uid} — ${KIND_LABEL[e.kind]} — ${fmtDateBR(e.captured_at)} — SHA-256 ${e.sha256.slice(0, 16)}…`).join("\n") || "• (evidências anexas)",
      prazo: fmtDateBR(addDays(nowIso(), 5)).split(" ")[0], data_acordo: agreement ? fmtDateBR(agreement.signed_at) : "—", data_hoje: fmtDateBR(nowIso()).split(" ")[0],
    },
    attachments: evs.map((e) => e.id),
    adv,
  };
}

export function createCommunication(caseId: number, kind: string, user: any) {
  const dup = get<any>(`SELECT * FROM communications WHERE case_id=? AND kind=? AND status IN ${PENDING}`, [caseId, kind]);
  if (dup) return dup.id;
  const tpl = get<any>("SELECT * FROM templates WHERE kind=? AND status='aprovado' ORDER BY version DESC LIMIT 1", [kind])
    || get<any>("SELECT * FROM templates WHERE kind=? ORDER BY version DESC LIMIT 1", [kind]);
  const { vars, attachments, adv } = caseVars(caseId);
  const contacts = all<any>("SELECT * FROM advertiser_contacts WHERE advertiser_id=? AND invalid=0 AND email IS NOT NULL AND validation!='sugerido' AND area IN ('marketing','juridico') ORDER BY (validation='validado') DESC, confidence DESC", [adv.id]);
  const recipients = contacts.filter((c) => EMAIL_RE.test(c.email)).slice(0, 3).map((c) => c.email);
  const subject = tpl ? renderTemplate(tpl.subject, vars) : `${COMM_KIND[kind].label} — ${vars.marca}`;
  const body = tpl ? renderTemplate(tpl.body, vars) : "";
  const status = !tpl || tpl.status !== "aprovado" ? "bloqueado_modelo" : "pendente";
  const comm = { subject, body, recipients, cc: [], attachments };
  const id = insert("communications", {
    case_id: caseId, advertiser_id: adv.id, template_id: tpl?.id, kind, stage: COMM_KIND[kind].stage, recipients: JSON.stringify(recipients), cc: "[]",
    subject, body, attachments: JSON.stringify(attachments), content_hash: contentHash(comm), legal_hash: sha256(legalBlocks(body)), status,
    due_at: addDays(nowIso(), 1), assignee_role: "marketing",
  });
  const c = get<any>("SELECT * FROM cases WHERE id=?", [caseId]);
  if (c.status === "aberto") update("cases", caseId, { status: "em_cadencia" });
  caseEvent(caseId, "comunicacao_preparada", user, { communicationId: id, kind, status });
  raiseAlert({ type: "aprovacao_pendente", severity: COMM_KIND[kind].legal ? "alta" : "media", title: `${COMM_KIND[kind].label} aguardando aprovação — ${adv.name}`, body: status === "bloqueado_modelo" ? "Modelo ainda não validado: indisponível para envio formal." : "", refType: "communication", refId: id, dedupe: `aprov:${id}` });
  return id;
}

// ---------------------------------------------------------------- Ações da Central de Aprovações
function canDecide(user: any, comm: any) {
  if (user.role === "admin") return true;
  if (comm.assignee_role === "juridico") return user.role === "juridico";
  return user.role === "marketing" || user.role === "juridico";
}

export function lastOccurrence(advertiserId: number) {
  return get<any>("SELECT observed_at, term, uf, run_id FROM ads WHERE advertiser_id=? AND is_own=0 ORDER BY observed_at DESC LIMIT 1", [advertiserId]);
}

export function revalidate(commId: number) {
  const comm = get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  const hours = getSetting("cadence").revalidationHours;
  const last = lastOccurrence(comm.advertiser_id);
  const ok = !!last && (now().getTime() - new Date(last.observed_at).getTime()) / 3600000 <= hours;
  const result = { ok, lastSeen: last?.observed_at || null, windowHours: hours, message: ok ? `Ocorrência confirmada em ${fmtDateBR(last.observed_at)}.` : `Nenhuma aparição nas últimas ${hours}h. A ausência em consultas amostrais não prova regularização; confirme antes de enviar.` };
  update("communications", commId, { revalidated_at: nowIso(), revalidation: JSON.stringify(result) });
  return result;
}

export async function approveAndSend(commId: number, user: any, opts: { force?: boolean; justification?: string } = {}) {
  const comm = get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  if (!comm) throw new Error("Comunicação não encontrada");
  if (!canDecide(user, comm)) throw new Error(comm.assignee_role === "juridico" ? "Esta comunicação está sob revisão do Jurídico." : "Perfil sem permissão de aprovação.");
  if (!["pendente", "revisao_juridica", "revalidacao", "falha_envio"].includes(comm.status)) throw new Error(`Status atual (${comm.status}) não permite aprovação.`);
  const tpl = comm.template_id ? get<any>("SELECT * FROM templates WHERE id=?", [comm.template_id]) : null;
  if (!tpl || tpl.status !== "aprovado") throw new Error("Modelo não validado: indisponível para envio formal.");
  if (COMM_KIND[comm.kind].legal && sha256(legalBlocks(comm.body)) !== comm.legal_hash && user.role !== "juridico" && user.role !== "admin")
    throw new Error("Trechos jurídicos protegidos foram alterados: requer validação do Jurídico.");
  const recipients = J<string[]>(comm.recipients, []);
  if (!recipients.length) throw new Error("Nenhum destinatário válido. Corrija os dados variáveis antes de aprovar.");
  const invalid = recipients.filter((r) => !EMAIL_RE.test(r));
  if (invalid.length) throw new Error(`Destinatários inválidos: ${invalid.join(", ")}`);
  const unconfirmed = recipients.filter((r) => get("SELECT 1 FROM advertiser_contacts WHERE lower(email)=lower(?) AND validation='sugerido'", [r]));
  if (unconfirmed.length) throw new Error(`E-mail sugerido (deduzido), ainda não confirmado: ${unconfirmed.join(", ")}. Valide o contato antes de aprovar o envio.`);
  const reval = revalidate(commId);
  if (!reval.ok && !opts.force) {
    update("communications", commId, { status: "revalidacao" });
    return { needsConfirmation: true, revalidation: reval };
  }
  // aprovação vinculada ao conteúdo exato
  update("communications", commId, { status: "aprovado", approved_by: user.id, approved_at: nowIso(), approved_hash: comm.content_hash });
  audit(user, "comunicacao.aprovar", "communication", commId, { hash: comm.content_hash, kind: comm.kind, forced: !!opts.force, justification: opts.justification || null, revalidation: reval });
  caseEvent(comm.case_id, "comunicacao_aprovada", user, { communicationId: commId, forced: !!opts.force });
  return sendApproved(commId, user);
}

async function sendApproved(commId: number, user: any) {
  const comm = get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  if (comm.approved_hash !== comm.content_hash) {
    update("communications", commId, { status: "pendente", approved_hash: null });
    throw new Error("Conteúdo alterado após a aprovação: aprovação invalidada.");
  }
  const evs = J<number[]>(comm.attachments, []).map((id) => get<any>("SELECT * FROM evidence WHERE id=?", [id])).filter(Boolean);
  try {
    const res = await sendMail({
      to: J(comm.recipients, []), cc: J(comm.cc, []), subject: comm.subject, text: stripMarkers(comm.body),
      attachments: evs.map((e) => ({ filename: `${e.uid}.${e.path.split(".").pop()}`, path: evidencePath(e) })),
    });
    const status = res.mode === "smtp" ? "enviado" : "simulado";
    update("communications", commId, { status, sent_at: nowIso(), delivery: JSON.stringify(res), error: null });
    if (res.rejected?.length) update("communications", commId, { status: "falha_envio", error: `Rejeitados: ${res.rejected.join(", ")}` });
    caseEvent(comm.case_id, status === "enviado" ? "comunicacao_enviada" : "comunicacao_simulada", user, { communicationId: commId, mode: res.mode });
    audit(user, "comunicacao.enviar", "communication", commId, { mode: res.mode, messageId: res.messageId });
    if (comm.kind === "encerramento") update("cases", comm.case_id, { status: "resolvido", closed_at: nowIso() });
    return { sent: status === "enviado", simulated: status === "simulado", mode: res.mode };
  } catch (e: any) {
    update("communications", commId, { status: "falha_envio", error: String(e.message) });
    caseEvent(comm.case_id, "falha_envio", user, { communicationId: commId, error: e.message });
    throw new Error("Falha de entrega: " + e.message);
  }
}

export function editCommunication(commId: number, user: any, patch: { subject?: string; body?: string; recipients?: string[]; cc?: string[] }) {
  const comm = get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  if (["enviado", "simulado", "arquivado"].includes(comm.status)) throw new Error("Comunicação já finalizada.");
  const next = {
    subject: patch.subject ?? comm.subject, body: patch.body ?? comm.body,
    recipients: patch.recipients ?? J(comm.recipients, []), cc: patch.cc ?? J(comm.cc, []), attachments: J(comm.attachments, []),
  };
  const legalChanged = sha256(legalBlocks(next.body)) !== comm.legal_hash;
  const hash = contentHash(next);
  const status = legalChanged && COMM_KIND[comm.kind].legal && user.role !== "juridico" && user.role !== "admin" ? "revisao_juridica" : comm.status === "bloqueado_modelo" ? "bloqueado_modelo" : "pendente";
  update("communications", commId, {
    subject: next.subject, body: next.body, recipients: JSON.stringify(next.recipients), cc: JSON.stringify(next.cc), content_hash: hash,
    approved_hash: null, approved_by: null, approved_at: null, status, assignee_role: status === "revisao_juridica" ? "juridico" : comm.assignee_role,
    legal_hash: legalChanged && (user.role === "juridico" || user.role === "admin") ? sha256(legalBlocks(next.body)) : comm.legal_hash,
  });
  audit(user, "comunicacao.editar", "communication", commId, { legalChanged, invalidatedApproval: !!comm.approved_hash });
  caseEvent(comm.case_id, "comunicacao_editada", user, { communicationId: commId, legalChanged });
  return { status, legalChanged };
}

export function decide(commId: number, user: any, action: "rejeitar" | "pausar" | "arquivar" | "retomar", reason = "") {
  const comm = get<any>("SELECT * FROM communications WHERE id=?", [commId]);
  if (!comm) throw new Error("Comunicação não encontrada");
  let status = comm.status;
  if (action === "rejeitar") {
    if (COMM_KIND[comm.kind].legal && comm.assignee_role !== "juridico") {
      status = "revisao_juridica";
      update("communications", commId, { status, assignee_role: "juridico" });
      raiseAlert({ type: "aprovacao_pendente", severity: "alta", title: `Notificação encaminhada ao Jurídico (#${commId})`, body: reason, refType: "communication", refId: commId, dedupe: `jur:${commId}` });
    } else { status = "rejeitado"; update("communications", commId, { status }); }
  } else if (action === "pausar") { status = "pausado"; update("communications", commId, { status }); update("cases", comm.case_id, { status: "pausado", pause_reason: reason || "Pausado na aprovação" }); }
  else if (action === "arquivar") { status = "arquivado"; update("communications", commId, { status }); }
  else if (action === "retomar") { status = "pendente"; update("communications", commId, { status }); update("cases", comm.case_id, { status: "em_cadencia", pause_reason: null }); }
  audit(user, `comunicacao.${action}`, "communication", commId, { reason });
  caseEvent(comm.case_id, `comunicacao_${action}`, user, { communicationId: commId, reason });
  return { status };
}

export function setCaseStatus(caseId: number, status: string, user: any, note = "") {
  const c = get<any>("SELECT * FROM cases WHERE id=?", [caseId]);
  update("cases", caseId, { status, closed_at: ["resolvido", "arquivado"].includes(status) ? nowIso() : null, pause_reason: ["pausado", "negociacao", "respondido"].includes(status) ? note : null });
  if (status === "respondido") raiseAlert({ type: "resposta_recebida", severity: "media", title: `Resposta recebida — caso #${caseId}`, body: note, refType: "case", refId: caseId });
  // suspende comunicações pendentes quando há resposta/negociação
  if (["respondido", "negociacao", "resolvido", "arquivado"].includes(status))
    for (const p of all<any>(`SELECT id FROM communications WHERE case_id=? AND status IN ${PENDING}`, [caseId])) update("communications", p.id, { status: "pausado" });
  audit(user, "caso.status", "case", caseId, { from: c.status, to: status, note });
  caseEvent(caseId, "status_alterado", user, { from: c.status, to: status, note });
}

// ---------------------------------------------------------------- Motor de cadência
export function cadenceTick(at = now()) {
  const cfg = getSetting("cadence");
  const cases = all<any>("SELECT * FROM cases WHERE status IN ('em_cadencia','possivel_regularizacao')");
  const out = { created: 0, regularized: 0 };
  for (const c of cases) {
    if (get(`SELECT 1 FROM communications WHERE case_id=? AND status IN ${PENDING}`, [c.id])) continue;
    const sent = all<any>("SELECT * FROM communications WHERE case_id=? AND status IN ('enviado','simulado') ORDER BY sent_at", [c.id]);
    if (!sent.length) continue;
    const last = sent[sent.length - 1];
    const persisted = !!get("SELECT 1 FROM ads WHERE advertiser_id=? AND is_own=0 AND observed_at>? LIMIT 1", [c.advertiser_id, last.sent_at]);
    const daysSince = (at.getTime() - new Date(last.sent_at).getTime()) / 86400000;
    // indício de regularização: sem aparições após o último envio, com amostra mínima de consultas na área do anunciante
    if (!persisted && daysSince >= cfg.regularizationDays && c.status === "em_cadencia") {
      const ufs = all<any>("SELECT DISTINCT uf FROM ads WHERE advertiser_id=?", [c.advertiser_id]).map((r) => r.uf);
      const runs = ufs.length ? get<any>(`SELECT COUNT(*) n FROM serp_runs WHERE status='done' AND finished_at>? AND uf IN (${ufs.map(() => "?").join(",")})`, [last.sent_at, ...ufs]).n : 0;
      if (runs >= cfg.regularizationMinRuns) {
        update("cases", c.id, { status: "possivel_regularizacao", pause_reason: `Sem aparições em ${runs} consultas desde ${fmtDateBR(last.sent_at)}. Requer avaliação humana.` });
        caseEvent(c.id, "possivel_regularizacao", null, { runs });
        out.regularized++;
      }
      continue;
    }
    if (c.status !== "em_cadencia" || !persisted) continue;
    const first = sent.find((s) => s.kind === "amigavel");
    if (last.kind === "amigavel" && daysSince >= cfg.reminderDays) { createCommunication(c.id, "lembrete", null); out.created++; }
    else if (last.kind === "lembrete" && daysSince >= Math.max(1, cfg.notificationDays - cfg.reminderDays) && (!first || (at.getTime() - new Date(first.sent_at).getTime()) / 86400000 >= cfg.notificationDays)) { createCommunication(c.id, "extrajudicial", null); out.created++; }
    else if (["extrajudicial", "reincidencia"].includes(last.kind) && daysSince >= cfg.notificationDays && c.status !== "juridico") {
      update("cases", c.id, { status: "juridico" });
      caseEvent(c.id, "escalado_juridico", null, { note: "Persistência após notificação extrajudicial" });
      raiseAlert({ type: "aprovacao_pendente", severity: "critica", title: `Caso #${c.id} escalado ao Jurídico`, body: "Ocorrência persiste após notificação extrajudicial.", refType: "case", refId: c.id });
    }
  }
  return out;
}

export function caseImpactSummary(caseId: number) {
  const c = get<any>("SELECT * FROM cases WHERE id=?", [caseId]);
  const n = get<any>("SELECT COUNT(*) n FROM ads WHERE advertiser_id=? AND is_own=0", [c.advertiser_id]).n;
  return { occurrences: n, label: fmtBRL(0) };
}
void deliveryMode;
