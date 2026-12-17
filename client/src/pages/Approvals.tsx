import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Send, Pencil, XCircle, PauseCircle, Archive, RefreshCw, Scale, ShieldAlert, Paperclip, ExternalLink, Play, Lock } from "lucide-react";
import { api, useApi, useApp, brl, dt, ago, num } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Modal, Field, Seg, ScoreBadge, Empty, ErrorBox } from "../ui";

export const COMM_STATUS: Record<string, [string, string]> = {
  pendente: ["Pendente", "warn"], revisao_juridica: ["Revisão jurídica", "serious"], revalidacao: ["Revalidar ocorrência", "warn"], bloqueado_modelo: ["Modelo não validado", "crit"],
  pausado: ["Pausada", ""], falha_envio: ["Falha de envio", "crit"], aprovado: ["Aprovada", "info"], enviado: ["Enviada", "good"], simulado: ["Simulada (sem SMTP)", "info"], rejeitado: ["Rejeitada", ""], arquivado: ["Arquivada", ""],
};

export default function Approvals() {
  const { meta } = useApp();
  const [sp, setSp] = useSearchParams();
  const [hist, setHist] = useState("fila");
  const [kind, setKind] = useState("");
  const { data, loading, error, reload } = useApi<any[]>(`/approvals${hist === "historico" ? "?status=historico" : ""}`, [hist]);
  const rows = useMemo(() => (data || []).filter((r) => !kind || r.kind === kind), [data, kind]);
  const sel = sp.get("id") ? Number(sp.get("id")) : rows[0]?.id || null;
  return (
    <>
      <div className="page-head">
        <div><h1>Central de aprovações</h1><p>Nenhuma comunicação externa é enviada sem aprovação humana individual. A aprovação é vinculada ao conteúdo exato; qualquer alteração a invalida. Antes do envio, a ocorrência é revalidada.</p></div>
        <div className="row"><Seg value={hist} onChange={setHist} options={[["fila", "Fila"], ["historico", "Histórico"]]} />
          <select className="input sm" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos os tipos</option>{Object.entries(meta.commKinds).map(([k, v]: any) => <option key={k} value={k}>{v.label}</option>)}</select></div>
      </div>
      {meta.deliveryMode !== "smtp" && <Note tone="warn">Envio de e-mail em modo <b>{meta.deliveryMode}</b>: mensagens aprovadas são gravadas na caixa de saída local e marcadas como “simuladas”, nunca como enviadas. Configure SMTP_URL para envio real.</Note>}
      {error && <ErrorBox error={error} retry={reload} />}
      <div className="split" style={{ gridTemplateColumns: "minmax(380px, 460px) 1fr", marginTop: 12 }}>
        <Card flush title={`${rows.length} item(ns)`}>
          {loading && !data ? <Loading /> : <Table id="approvals" rows={rows} maxHeight={760} onRow={(r) => setSp({ id: String(r.id) })} selected={(r) => r.id === sel} cols={[
            { key: "advertiser", label: "Anunciante", render: (r) => <div><b>{r.advertiser}</b>{r.is_demo ? <span className="faint"> (demo)</span> : null}<div className="faint" style={{ fontSize: 12 }}>{meta.commKinds[r.kind]?.label}{r.recurrence ? " · reincidente" : ""}</div></div> },
            { key: "status", label: "Status", render: (r) => <Badge tone={COMM_STATUS[r.status]?.[1]}>{COMM_STATUS[r.status]?.[0] || r.status}</Badge> },
            { key: "score", label: "Score", num: true, render: (r) => r.score ? Math.round(r.score) : "—" },
            { key: "impact", label: "Impacto est.", num: true, render: (r) => r.impact ? brl(r.impact) : "—", hidden: true },
            { key: "occurrences", label: "Ocorr.", num: true, hidden: true },
            { key: "evidences", label: "Evid.", num: true, hidden: true },
            { key: "created_at", label: "Criada", render: (r) => ago(r.created_at) },
            { key: "due_at", label: "Prazo", render: (r) => r.due_at ? dt(r.due_at) : "—", hidden: true },
            { key: "assignee_role", label: "Responsável", hidden: true },
            { key: "approver", label: "Aprovador", hidden: hist !== "historico" },
          ]} empty="Fila vazia — nenhuma comunicação aguardando decisão." />}
        </Card>
        {sel ? <Detail key={sel} id={sel} onChanged={reload} /> : <Card><Empty>Selecione um item.</Empty></Card>}
      </div>
    </>
  );
}

function renderBody(body: string) {
  const parts = body.split(/(\[\[JURIDICO\]\][\s\S]*?\[\[\/JURIDICO\]\])/g);
  return parts.map((p, i) => p.startsWith("[[JURIDICO]]") ? <span key={i} className="legal-block" title="Trecho jurídico protegido — alteração exige validação do Jurídico">{p.replace("[[JURIDICO]]", "").replace("[[/JURIDICO]]", "")}</span> : <span key={i}>{p}</span>);
}

function Detail({ id, onChanged }: { id: number; onChanged: () => void }) {
  const { meta, user, toast, reloadMeta } = useApp();
  const nav = useNavigate();
  const { data: d, loading, reload } = useApi(`/communications/${id}`, [id]);
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);
  const [decision, setDecision] = useState<string | null>(null);
  const [force, setForce] = useState<any>(null);
  if (loading || !d) return <Card><Loading rows={10} /></Card>;
  const c = d.communication, a = d.advertiser;
  const finished = ["enviado", "simulado", "arquivado", "rejeitado"].includes(c.status);
  const legal = meta.commKinds[c.kind]?.legal;
  const canDecide = user.role === "admin" || (c.assignee_role === "juridico" ? user.role === "juridico" : ["marketing", "juridico"].includes(user.role));
  const refresh = () => { reload(); onChanged(); reloadMeta(); };
  const approve = async (forceSend = false, justification = "") => {
    setBusy("approve");
    try {
      const r = await api(`/communications/${id}/approve`, { body: { force: forceSend, justification } });
      if (r.needsConfirmation) { setForce(r.revalidation); return; }
      toast(r.sent ? "Comunicação aprovada e enviada" : `Aprovada; envio simulado (modo ${r.mode}) — registrada na caixa de saída`); setForce(null); refresh();
    } catch (e: any) { toast(e.message, true); refresh(); } finally { setBusy(""); }
  };
  const revalidate = async () => { setBusy("reval"); try { const r = await api(`/communications/${id}/revalidate`, { body: {} }); toast(r.message, !r.ok); reload(); } finally { setBusy(""); } };
  return (
    <div className="stack lg">
      <Card title={<span className="row">#{c.id} · {meta.commKinds[c.kind]?.label}<Badge tone={COMM_STATUS[c.status]?.[1]}>{COMM_STATUS[c.status]?.[0] || c.status}</Badge>{legal && <Badge tone="serious"><Scale size={12} />jurídica</Badge>}</span>}
        actions={<Button size="sm" tone="ghost" icon={<ExternalLink size={14} />} onClick={() => nav(`/anunciantes/${a.id}`)}>Anunciante</Button>}>
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div className="stack">
            {d.screenshot ? <><img className="evidence-img" style={{ maxHeight: 320, objectFit: "cover", objectPosition: "top", cursor: "zoom-in" }} src={`/api/evidence/${d.screenshot.id}/file`} alt="Captura da página de resultados" onClick={() => nav(`/evidencias?id=${d.screenshot.id}`)} />
              {d.screenshot.synthetic ? <Badge tone="warn">imagem sintética de demonstração</Badge> : <span className="faint mono" style={{ fontSize: 11 }}>SHA-256 {d.screenshot.sha256.slice(0, 24)}…</span>}</> : <Note tone="warn">Sem captura de tela anexada.</Note>}
          </div>
          <dl className="kv" style={{ gridTemplateColumns: "130px 1fr" }}>
            <dt>Anunciante</dt><dd><b>{a.name}</b> · {a.primary_domain}</dd>
            <dt>Impacto</dt><dd><ScoreBadge score={a.score} level={a.score_level} /> {d.impact && <span className="faint">· sobrecusto est. {brl(d.impact.extraSpend)}</span>}</dd>
            <dt>Termo / local</dt><dd>{d.lastAd ? `${d.lastAd.term} · ${d.lastAd.municipality}/${d.lastAd.uf} · ${d.lastAd.device}` : "—"}</dd>
            <dt>Anúncio</dt><dd>{d.lastAd ? <><b>{d.lastAd.title}</b><div className="faint" style={{ fontSize: 12 }}>{d.lastAd.description}</div></> : "—"}</dd>
            <dt>Última aparição</dt><dd>{d.lastAd ? dt(d.lastAd.observed_at) : "—"}</dd>
            <dt>Última verificação</dt><dd>{c.revalidation ? <><Badge tone={c.revalidation.ok ? "good" : "warn"}>{c.revalidation.ok ? "confirmada" : "não confirmada"}</Badge> {dt(c.revalidated_at)}<div className="faint" style={{ fontSize: 12 }}>{c.revalidation.message}</div></> : "ainda não revalidada"}</dd>
            <dt>Caso</dt><dd>#{d.case.id} · {meta.caseStatus[d.case.status]}{d.case.recurrence ? " · reincidência" : ""}</dd>
            <dt>Modelo</dt><dd>{d.template ? <>{d.template.name} v{d.template.version} <Badge tone={d.template.status === "aprovado" ? "good" : "crit"}>{d.template.status === "aprovado" ? "validado pelo Jurídico" : d.template.status}</Badge></> : "—"}</dd>
            {d.agreements.length > 0 && <><dt>Acordos</dt><dd>{d.agreements.map((g: any) => `#${g.id} (${g.status})`).join(", ")}</dd></>}
          </dl>
        </div>
      </Card>

      <Card title="Mensagem" actions={!finished && canDecide && <Button size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>Corrigir dados variáveis</Button>}>
        <dl className="kv" style={{ gridTemplateColumns: "110px 1fr", marginBottom: 10 }}>
          <dt>Para</dt><dd>{c.recipients.length ? c.recipients.join(", ") : <Badge tone="crit">sem destinatário válido</Badge>}</dd>
          {c.cc.length > 0 && <><dt>Cc</dt><dd>{c.cc.join(", ")}</dd></>}
          <dt>Assunto</dt><dd><b>{c.subject}</b></dd>
          <dt>Anexos</dt><dd className="row">{d.attachments.map((x: any) => <a key={x.id} className="chip" onClick={() => nav(`/evidencias?id=${x.id}`)}><Paperclip size={12} />{meta.evidenceKinds[x.kind]?.split(" ").slice(0, 2).join(" ")} {x.synthetic ? "(sintética)" : ""}</a>)}{!d.attachments.length && "—"}</dd>
        </dl>
        <div className="mail-preview">{renderBody(c.body)}</div>
        {legal && <p className="faint row" style={{ fontSize: 12 }}><Lock size={12} />Trechos destacados são jurídicos protegidos. Alterá-los envia a comunicação para revisão do Jurídico.</p>}
        {c.error && <Note tone="crit">Erro: {c.error}</Note>}
        <p className="faint mono" style={{ fontSize: 11 }}>Hash do conteúdo: {c.content_hash}{c.approved_hash ? ` · aprovado por usuário #${c.approved_by} em ${dt(c.approved_at)}` : ""}</p>
      </Card>

      {!finished && <Card title="Decisão">
        {!canDecide ? <Note>{c.assignee_role === "juridico" ? "Item sob revisão do Jurídico." : "Seu perfil não pode decidir sobre comunicações."}</Note> :
          c.status === "bloqueado_modelo" ? <Note tone="crit">O modelo desta comunicação não está validado pelo Jurídico e não pode ser usado em envio formal. Valide o modelo em Casos e comunicações → Modelos.</Note> :
            <div className="row">
              {c.status === "pausado" ? <Button tone="primary" icon={<Play size={16} />} onClick={async () => { await api(`/communications/${id}/decide`, { body: { action: "retomar" } }); refresh(); }}>Retomar</Button> :
                <Button tone="primary" icon={<Send size={16} />} loading={busy === "approve"} onClick={() => approve()}>Aprovar e enviar</Button>}
              <Button icon={<RefreshCw size={16} />} loading={busy === "reval"} onClick={revalidate}>Revalidar ocorrência</Button>
              <Button icon={<XCircle size={16} />} onClick={() => setDecision("rejeitar")}>{legal && c.assignee_role !== "juridico" ? "Rejeitar e encaminhar ao Jurídico" : "Rejeitar"}</Button>
              <Button icon={<PauseCircle size={16} />} onClick={() => setDecision("pausar")}>Pausar cadência</Button>
              <Button tone="ghost" icon={<Archive size={16} />} onClick={() => setDecision("arquivar")}>Arquivar</Button>
            </div>}
      </Card>}

      <div className="grid g2" style={{ alignItems: "start" }}>
        <Card title="Histórico do caso"><div className="timeline">{d.history.map((h: any) => <div key={h.id} className="tl-item"><div style={{ fontSize: 13 }}><b>{h.kind.replace(/_/g, " ")}</b> {h.user ? `· ${h.user}` : "· sistema"}</div><div className="faint" style={{ fontSize: 12 }}>{dt(h.at)}</div></div>)}</div></Card>
        <Card title="Comunicações anteriores" flush><Table rows={d.previous} cols={[{ key: "id", label: "#" }, { key: "kind", label: "Tipo", render: (r: any) => meta.commKinds[r.kind]?.label }, { key: "status", label: "Status", render: (r: any) => COMM_STATUS[r.status]?.[0] || r.status }, { key: "sent_at", label: "Envio", render: (r: any) => dt(r.sent_at) }]} empty="Primeira comunicação do caso." /></Card>
      </div>

      {editing && <EditComm c={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
      {decision && <DecisionModal action={decision} legal={legal} onClose={() => setDecision(null)} onConfirm={async (reason) => { try { const r = await api(`/communications/${id}/decide`, { body: { action: decision, reason } }); toast(r.status === "revisao_juridica" ? "Encaminhada ao Jurídico" : "Decisão registrada"); setDecision(null); refresh(); } catch (e: any) { toast(e.message, true); } }} />}
      {force && <ForceModal reval={force} onClose={() => { setForce(null); refresh(); }} onConfirm={(j) => approve(true, j)} />}
    </div>
  );
}

function EditComm({ c, onClose, onSaved }: any) {
  const { toast } = useApp();
  const [f, setF] = useState({ subject: c.subject, body: c.body, recipients: c.recipients.join(", "), cc: c.cc.join(", ") });
  const save = async () => {
    const r = await api(`/communications/${c.id}`, { method: "PUT", body: { subject: f.subject, body: f.body, recipients: f.recipients.split(/[,;\s]+/).filter(Boolean), cc: f.cc.split(/[,;\s]+/).filter(Boolean) } });
    toast(r.legalChanged ? "Trecho jurídico alterado: enviado para revisão do Jurídico" : "Alterações salvas — aprovação anterior (se houver) foi invalidada"); onSaved();
  };
  return (
    <Modal wide title="Corrigir comunicação" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save}>Salvar alterações</Button></>}>
      <div className="stack lg">
        <Note tone="warn">Qualquer alteração invalida aprovações anteriores. Alterar trechos entre [[JURIDICO]] e [[/JURIDICO]] exige validação do Jurídico.</Note>
        <div className="grid g2"><Field label="Destinatários"><input className="input" value={f.recipients} onChange={(e) => setF({ ...f, recipients: e.target.value })} /></Field><Field label="Cópia"><input className="input" value={f.cc} onChange={(e) => setF({ ...f, cc: e.target.value })} /></Field></div>
        <Field label="Assunto"><input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
        <Field label="Mensagem"><textarea className="textarea mono" rows={16} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function DecisionModal({ action, legal, onClose, onConfirm }: { action: string; legal: boolean; onClose: () => void; onConfirm: (r: string) => void }) {
  const [reason, setReason] = useState("");
  const L: Record<string, string> = { rejeitar: legal ? "Rejeitar e encaminhar ao Jurídico" : "Rejeitar", pausar: "Pausar cadência", arquivar: "Arquivar" };
  return (
    <Modal title={L[action]} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" disabled={action !== "arquivar" && !reason.trim()} onClick={() => onConfirm(reason)}>Confirmar</Button></>}>
      <Field label="Motivo (registrado no histórico e na auditoria)"><textarea className="textarea" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}

function ForceModal({ reval, onClose, onConfirm }: { reval: any; onClose: () => void; onConfirm: (j: string) => void }) {
  const [j, setJ] = useState("");
  return (
    <Modal title={<span className="row"><ShieldAlert size={18} />Ocorrência não confirmada</span>} onClose={onClose} footer={<><Button onClick={onClose}>Não enviar</Button><Button tone="danger" disabled={j.trim().length < 10} onClick={() => onConfirm(j)}>Enviar mesmo assim</Button></>}>
      <div className="stack">
        <Note tone="warn">{reval.message}</Note>
        <p>Última aparição: {reval.lastSeen ? dt(reval.lastSeen) : "nunca"} (janela de {reval.windowHours} h). O envio sem confirmação recente exige justificativa, registrada na auditoria.</p>
        <Field label="Justificativa (mín. 10 caracteres)"><textarea className="textarea" rows={3} value={j} onChange={(e) => setJ(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
