import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, CheckCircle2, Scale, FileSignature } from "lucide-react";
import { api, useApi, useApp, dt, canEdit } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Modal, Field, Tabs, Drawer, ScoreBadge, MultiSelect } from "../ui";
import { COMM_STATUS } from "./Approvals";

const CASE_TONE: Record<string, string> = { aberto: "warn", em_cadencia: "info", respondido: "info", negociacao: "info", possivel_regularizacao: "good", pausado: "", juridico: "serious", resolvido: "good", arquivado: "" };

export default function Cases() {
  const [tab, setTab] = useState("casos");
  return (
    <>
      <div className="page-head"><div><h1>Casos e comunicações</h1><p>Ciclo de vida de cada caso (ocorrência → cadência → resposta/negociação → resolução), modelos versionados com trechos jurídicos protegidos e cadência configurável contada a partir dos envios efetivos.</p></div></div>
      <Tabs value={tab} onChange={setTab} tabs={[["casos", "Casos"], ["modelos", "Modelos de comunicação"]]} />
      <div style={{ marginTop: 14 }}>{tab === "casos" ? <CaseList /> : <Templates />}</div>
    </>
  );
}

function CaseList() {
  const { meta } = useApp();
  const [sp, setSp] = useSearchParams();
  const [st, setSt] = useState<string[]>([]);
  const { data, loading, reload } = useApi<any[]>("/cases");
  const rows = useMemo(() => (data || []).filter((c) => !st.length || st.includes(c.status)), [data, st]);
  const open = sp.get("id") ? Number(sp.get("id")) : null;
  return (
    <Card flush title={<MultiSelect label="Status" options={Object.entries(meta.caseStatus).map(([k, v]) => ({ value: k, label: v as string }))} value={st} onChange={setSt} />}>
      {loading && !data ? <Loading /> : <Table id="cases" rows={rows} maxHeight={680} onRow={(r) => setSp({ id: String(r.id) })} cols={[
        { key: "id", label: "#", num: true },
        { key: "advertiser", label: "Anunciante", render: (r) => <><b>{r.advertiser}</b>{r.is_demo ? <span className="faint"> (demo)</span> : null}</> },
        { key: "score", label: "Score", render: (r) => <ScoreBadge score={r.score} level={r.score_level} />, sort: (r) => r.score },
        { key: "status", label: "Status", render: (r) => <Badge tone={CASE_TONE[r.status]}>{meta.caseStatus[r.status] || r.status}</Badge> },
        { key: "recurrence", label: "Reincidência", render: (r) => r.recurrence ? <Badge tone="serious">sim</Badge> : "—" },
        { key: "last_kind", label: "Última comunicação", render: (r) => meta.commKinds[r.last_kind]?.label || "—" },
        { key: "sent", label: "Enviadas", num: true },
        { key: "opened_at", label: "Aberto", render: (r) => dt(r.opened_at) },
        { key: "last_occurrence_at", label: "Última ocorrência", render: (r) => dt(r.last_occurrence_at) },
        { key: "closed_at", label: "Encerrado", render: (r) => dt(r.closed_at), hidden: true },
        { key: "pause_reason", label: "Motivo pausa", hidden: true },
      ]} />}
      {open && <CaseDrawer id={open} onClose={() => { sp.delete("id"); setSp(sp); }} onChanged={reload} />}
    </Card>
  );
}

function CaseDrawer({ id, onClose, onChanged }: any) {
  const { meta, user, toast } = useApp();
  const nav = useNavigate();
  const { data, loading, reload } = useApi(`/cases/${id}`, [id]);
  const [status, setStatus] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [agreement, setAgreement] = useState(false);
  if (loading || !data) return <Drawer title={`Caso #${id}`} onClose={onClose}><Loading /></Drawer>;
  const c = data.case;
  const changeStatus = async () => { await api(`/cases/${id}/status`, { body: { status, note } }); toast("Status atualizado; comunicações pendentes foram suspensas quando aplicável"); setStatus(null); reload(); onChanged(); };
  const newComm = async (kind: string) => { try { const r = await api(`/cases/${id}/communication`, { body: { kind } }); toast(r.id ? "Comunicação criada e enviada para aprovação" : "Já existe comunicação equivalente pendente"); reload(); onChanged(); } catch (e: any) { toast(e.message, true); } };
  return (
    <Drawer wide title={<span className="row">Caso #{c.id} · {c.advertiser}<Badge tone={CASE_TONE[c.status]}>{meta.caseStatus[c.status]}</Badge></span>} onClose={onClose}
      footer={canEdit(user) && <>
        <Button onClick={() => nav(`/anunciantes/${c.advertiser_id}`)}>Anunciante</Button>
        <select className="input" value="" onChange={(e) => e.target.value && newComm(e.target.value)}><option value="">Nova comunicação…</option>{Object.entries(meta.commKinds).map(([k, v]: any) => <option key={k} value={k}>{v.label}</option>)}</select>
        <select className="input" value="" onChange={(e) => e.target.value && setStatus(e.target.value)}><option value="">Alterar status…</option>{Object.entries(meta.caseStatus).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</select>
        <Button tone="primary" icon={<FileSignature size={16} />} onClick={() => setAgreement(true)}>Registrar acordo</Button>
      </>}>
      <div className="stack lg">
        {c.status === "possivel_regularizacao" && <Note>Possível regularização: o anunciante não foi observado durante o período mínimo configurado. Uma única ausência não comprova regularização — confirme antes de encerrar.</Note>}
        <dl className="kv"><dt>Aberto em</dt><dd>{dt(c.opened_at)}</dd><dt>Última ocorrência</dt><dd>{dt(c.last_occurrence_at)}</dd><dt>Reincidência</dt><dd>{c.recurrence ? "sim" : "não"}</dd>{c.pause_reason && <><dt>Pausa</dt><dd>{c.pause_reason}</dd></>}{data.agreement && <><dt>Acordo</dt><dd>#{data.agreement.id} — {data.agreement.status}</dd></>}</dl>
        <Card title="Comunicações" flush><Table rows={data.communications} onRow={(r: any) => nav(`/aprovacoes?id=${r.id}`)} cols={[
          { key: "id", label: "#" }, { key: "kind", label: "Tipo", render: (r: any) => meta.commKinds[r.kind]?.label },
          { key: "status", label: "Status", render: (r: any) => <Badge tone={COMM_STATUS[r.status]?.[1]}>{COMM_STATUS[r.status]?.[0] || r.status}</Badge> },
          { key: "created_at", label: "Criada", render: (r: any) => dt(r.created_at) }, { key: "sent_at", label: "Enviada", render: (r: any) => dt(r.sent_at) }, { key: "due_at", label: "Prazo", render: (r: any) => dt(r.due_at) },
        ]} /></Card>
        <Card title="Linha do tempo"><div className="timeline">{data.events.map((e: any) => <div key={e.id} className="tl-item"><b style={{ fontSize: 13 }}>{e.kind.replace(/_/g, " ")}</b> <span className="faint">· {e.user || "sistema"} · {dt(e.at)}</span>{e.details && e.details !== "{}" && <div className="faint mono" style={{ fontSize: 11 }}>{e.details}</div>}</div>)}</div></Card>
      </div>
      {status && <Modal title={`Alterar status para “${meta.caseStatus[status]}”`} onClose={() => setStatus(null)} footer={<><Button onClick={() => setStatus(null)}>Cancelar</Button><Button tone="primary" onClick={changeStatus}>Confirmar</Button></>}>
        <Field label="Observação"><textarea className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {["respondido", "negociacao", "resolvido", "pausado"].includes(status) && <Note>Comunicações pendentes deste caso serão suspensas automaticamente.</Note>}
      </Modal>}
      {agreement && <AgreementModal caseId={c.id} advertiserId={c.advertiser_id} onClose={() => setAgreement(false)} onSaved={() => { setAgreement(false); reload(); onChanged(); }} />}
    </Drawer>
  );
}

export function AgreementModal({ caseId, advertiserId, onClose, onSaved }: any) {
  const { meta, toast } = useApp();
  const [f, setF] = useState<any>({ signed_at: new Date().toISOString().slice(0, 10), commitments: "", deadline: "", keywords: [], territories: [], responsible: "", conditions: "", documents: "" });
  const save = async () => {
    await api("/agreements", { body: { ...f, case_id: caseId, advertiser_id: advertiserId, responsible: f.responsible.split(",").map((s: string) => s.trim()).filter(Boolean), documents: f.documents.split("\n").filter(Boolean), signed_at: new Date(f.signed_at + "T12:00:00").toISOString() } });
    toast("Acordo registrado; monitoramento de descumprimento ativo"); onSaved();
  };
  return (
    <Modal wide title="Registrar acordo" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" disabled={!f.commitments} onClick={save}>Registrar</Button></>}>
      <div className="grid g2">
        <Field label="Data do acordo"><input className="input" type="date" value={f.signed_at} onChange={(e) => setF({ ...f, signed_at: e.target.value })} /></Field>
        <Field label="Prazo para adequação"><input className="input" type="date" value={f.deadline} onChange={(e) => setF({ ...f, deadline: e.target.value })} /></Field>
        <Field label="Palavras-chave abrangidas"><MultiSelect label="Todas as monitoradas" searchable options={meta.keywords.map((k: any) => ({ value: k.term, label: k.term }))} value={f.keywords} onChange={(v) => setF({ ...f, keywords: v })} /></Field>
        <Field label="Territórios"><MultiSelect label="Todo o Brasil" options={meta.states.map((s: any) => ({ value: s.uf, label: s.uf }))} value={f.territories} onChange={(v) => setF({ ...f, territories: v })} /></Field>
        <Field label="Responsáveis (separados por vírgula)"><input className="input" value={f.responsible} onChange={(e) => setF({ ...f, responsible: e.target.value })} /></Field>
        <Field label="Documentos (um por linha)"><textarea className="textarea" rows={2} value={f.documents} onChange={(e) => setF({ ...f, documents: e.target.value })} /></Field>
        <div className="span2"><Field label="Compromissos assumidos"><textarea className="textarea" rows={3} value={f.commitments} onChange={(e) => setF({ ...f, commitments: e.target.value })} /></Field></div>
        <div className="span2"><Field label="Condições específicas"><textarea className="textarea" rows={2} value={f.conditions} onChange={(e) => setF({ ...f, conditions: e.target.value })} /></Field></div>
      </div>
    </Modal>
  );
}

const TPL_TONE: Record<string, string> = { aprovado: "good", rascunho: "warn", arquivado: "" };
function Templates() {
  const { meta, user, toast } = useApp();
  const { data, loading, reload } = useApi<any[]>("/templates");
  const [edit, setEdit] = useState<any>(null);
  const approve = async (t: any) => { await api(`/templates/${t.id}/approve`, { body: {} }); toast("Modelo validado pelo Jurídico"); reload(); };
  if (loading && !data) return <Loading />;
  const kinds = Object.keys(meta.commKinds);
  return (
    <div className="stack lg">
      <Note icon={<Scale size={16} />}>Modelos só ficam disponíveis para envio formal após validação do Jurídico. Trechos entre <code>[[JURIDICO]]</code> e <code>[[/JURIDICO]]</code> são protegidos: apenas o Jurídico pode alterá-los. Cada alteração gera nova versão. Variáveis: <code>{"{{anunciante}} {{nome_comercial}} {{cnpj}} {{dominio}} {{empresa}} {{marca}} {{termos}} {{municipios}} {{data_primeira}} {{data_ultima}} {{qtd_ocorrencias}} {{qtd_evidencias}} {{lista_evidencias}} {{prazo}} {{data_acordo}} {{data_hoje}}"}</code>.</Note>
      <div className="grid g2">{kinds.map((k) => {
        const versions = (data || []).filter((t) => t.kind === k);
        const cur = versions[0];
        return (
          <Card key={k} title={<span className="row">{meta.commKinds[k].label}{meta.commKinds[k].legal && <Badge tone="serious">jurídica</Badge>}</span>} actions={canEdit(user) && <Button size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ kind: k, name: cur?.name || meta.commKinds[k].label, subject: cur?.subject || "", body: cur?.body || "" })}>Nova versão</Button>}>
            {cur ? <div className="stack">
              <div className="row"><b>v{cur.version}</b><Badge tone={TPL_TONE[cur.status]}>{cur.status === "aprovado" ? `validado por ${cur.approver || "Jurídico"}` : "rascunho — indisponível para envio formal"}</Badge>
                {cur.status !== "aprovado" && ["juridico", "admin"].includes(user.role) && <Button size="sm" tone="primary" icon={<CheckCircle2 size={14} />} onClick={() => approve(cur)}>Validar (Jurídico)</Button>}</div>
              <div className="faint" style={{ fontSize: 12 }}>Assunto: {cur.subject}</div>
              <div className="mail-preview" style={{ maxHeight: 200, overflow: "auto", fontSize: 12 }}>{cur.body.split(/(\[\[JURIDICO\]\][\s\S]*?\[\[\/JURIDICO\]\])/g).map((p: string, i: number) => p.startsWith("[[JURIDICO]]") ? <span key={i} className="legal-block">{p}</span> : p)}</div>
              {versions.length > 1 && <details><summary className="faint" style={{ fontSize: 12, cursor: "pointer" }}>{versions.length - 1} versão(ões) anterior(es)</summary>{versions.slice(1).map((v) => <div key={v.id} className="faint" style={{ fontSize: 12 }}>v{v.version} · {v.status} · {dt(v.created_at)}</div>)}</details>}
            </div> : <span className="faint">Sem modelo.</span>}
          </Card>);
      })}</div>
      {edit && <Modal wide title={`Nova versão — ${meta.commKinds[edit.kind].label}`} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancelar</Button><Button tone="primary" onClick={async () => { try { await api("/templates", { body: edit }); toast("Nova versão criada como rascunho (requer validação do Jurídico)"); setEdit(null); reload(); } catch (e: any) { toast(e.message, true); } }}>Salvar versão</Button></>}>
        <div className="stack lg">
          <Field label="Nome"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Assunto"><input className="input" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></Field>
          <Field label="Corpo"><textarea className="textarea mono" rows={18} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
        </div>
      </Modal>}
    </div>
  );
}
