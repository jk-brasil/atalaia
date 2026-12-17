import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCheck, Plus, Trash2 } from "lucide-react";
import { api, useApi, useApp, dt, ago } from "../lib";
import { Card, Badge, Table, Tabs, Button, Modal, Field, MultiSelect, Seg, SEV_TONE, SEV_LABEL, Note, Loading } from "../ui";

const REF: Record<string, (id: any) => string> = { advertiser: (id) => `/anunciantes/${id}`, communication: (id) => `/aprovacoes?id=${id}`, case: (id) => `/casos?id=${id}`, agreement: () => `/acordos`, monitor: () => `/monitoramento`, run: () => `/monitoramento` };
const CHANNELS: [string, string][] = [["app", "Plataforma"], ["email", "E-mail"], ["teams", "Microsoft Teams"], ["webhook", "Webhook"], ["whatsapp", "WhatsApp (autorizado)"]];

export default function Alerts() {
  const { meta, user, reloadMeta } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState("alertas");
  const [unread, setUnread] = useState(false);
  const { data, loading, reload } = useApi<any[]>(`/alerts${unread ? "?unread=1" : ""}`, [unread]);
  const markAll = async () => { await api("/alerts/read", { body: {} }); reload(); reloadMeta(); };
  return (
    <>
      <div className="page-head"><div><h1>Alertas</h1><p>Alertas deduplicados por tipo, referência e dia, com prioridade e canais configuráveis. Resumos periódicos agrupam alertas de menor severidade.</p></div>
        {tab === "alertas" && <div className="row"><Seg value={unread ? "u" : "a"} onChange={(v) => setUnread(v === "u")} options={[["a", "Todos"], ["u", "Não lidos"]]} /><Button icon={<CheckCheck size={16} />} onClick={markAll}>Marcar todos como lidos</Button></div>}</div>
      <Tabs value={tab} onChange={setTab} tabs={[["alertas", "Alertas"], ["regras", "Regras de notificação"]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "alertas" ? <Card flush>{loading && !data ? <Loading /> : <Table id="alerts" rows={data || []} maxHeight={700} onRow={async (a) => { if (!a.read_at) { await api("/alerts/read", { body: { ids: [a.id] } }); reloadMeta(); } if (REF[a.ref_type]) nav(REF[a.ref_type](a.ref_id)); }} cols={[
          { key: "severity", label: "Severidade", render: (a) => <Badge tone={SEV_TONE[a.severity]}>{SEV_LABEL[a.severity]}</Badge>, sort: (a) => ["baixa", "media", "alta", "critica"].indexOf(a.severity) },
          { key: "type", label: "Tipo", render: (a) => meta.alertTypes[a.type] || a.type },
          { key: "title", label: "Alerta", className: "wrap", render: (a) => <><span style={{ fontWeight: a.read_at ? 400 : 650 }}>{a.title}</span>{a.body && <div className="faint" style={{ fontSize: 12 }}>{a.body}</div>}</> },
          { key: "channels", label: "Canais", render: (a) => { try { return Object.entries(JSON.parse(a.channels || "{}")).map(([k, v]) => `${k}: ${v}`).join(" · ") || "plataforma"; } catch { return "—"; } }, hidden: true },
          { key: "created_at", label: "Quando", render: (a) => <span title={dt(a.created_at)}>{ago(a.created_at)}</span> },
        ]} />}</Card> : <Rules admin={user.role === "admin"} />}
      </div>
    </>
  );
}

function Rules({ admin }: { admin: boolean }) {
  const { meta, toast } = useApp();
  const { data, reload } = useApi<any[]>("/notification-rules");
  const [edit, setEdit] = useState<any>(null);
  const save = async () => {
    const body = { ...edit, recipients: typeof edit.recipients === "string" ? edit.recipients.split(/[,;\s]+/).filter(Boolean) : edit.recipients };
    if (edit.id) await api(`/notification-rules/${edit.id}`, { method: "PUT", body }); else await api("/notification-rules", { body });
    toast("Regra salva"); setEdit(null); reload();
  };
  return (
    <div className="stack lg">
      <Note>Canais externos (Teams, webhook, WhatsApp, SMTP) dependem de credenciais configuradas no servidor. WhatsApp apenas para destinatários que autorizaram o recebimento. Estado atual de envio de e-mail: <b>{meta.deliveryMode}</b>.</Note>
      <Card flush title="Regras" actions={admin && <Button size="sm" icon={<Plus size={14} />} onClick={() => setEdit({ trigger: "anunciante_critico", channels: ["app"], recipients: "", min_severity: "media", digest_minutes: 0, enabled: true })}>Nova regra</Button>}>
        <Table rows={data || []} onRow={(r) => admin && setEdit({ ...r, recipients: r.recipients.join(", "), enabled: !!r.enabled })} cols={[
          { key: "trigger", label: "Gatilho", render: (r) => r.trigger === "*" ? "Todos" : meta.alertTypes[r.trigger] || r.trigger },
          { key: "channels", label: "Canais", render: (r) => r.channels.join(", ") }, { key: "recipients", label: "Destinatários", render: (r) => r.recipients.join(", ") || "—" },
          { key: "min_severity", label: "Severidade mínima", render: (r) => SEV_LABEL[r.min_severity] }, { key: "digest_minutes", label: "Agrupamento", render: (r) => r.digest_minutes ? `resumo a cada ${r.digest_minutes} min` : "imediato" },
          { key: "enabled", label: "Ativa", render: (r) => r.enabled ? <Badge tone="good">sim</Badge> : <Badge>não</Badge> },
          { key: "x", label: "", render: (r) => admin && <Button size="sm" tone="ghost" icon={<Trash2 size={14} />} aria-label="Excluir" onClick={async (e: any) => { e.stopPropagation(); await api(`/notification-rules/${r.id}`, { method: "DELETE" }); reload(); }} /> },
        ]} />
      </Card>
      {edit && <Modal title={edit.id ? "Editar regra" : "Nova regra"} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancelar</Button><Button tone="primary" onClick={save}>Salvar</Button></>}>
        <div className="stack lg">
          <Field label="Gatilho"><select className="input" value={edit.trigger} onChange={(e) => setEdit({ ...edit, trigger: e.target.value })}><option value="*">Todos os tipos</option>{Object.entries(meta.alertTypes).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</select></Field>
          <Field label="Canais"><MultiSelect label="Canais" options={CHANNELS.map(([v, l]) => ({ value: v, label: l }))} value={edit.channels} onChange={(v) => setEdit({ ...edit, channels: v })} /></Field>
          <Field label="Destinatários (e-mails ou telefones, conforme o canal)"><input className="input" value={edit.recipients} onChange={(e) => setEdit({ ...edit, recipients: e.target.value })} /></Field>
          <Field label="Severidade mínima"><Seg value={edit.min_severity} onChange={(v) => setEdit({ ...edit, min_severity: v })} options={[["baixa", "Baixa"], ["media", "Média"], ["alta", "Alta"], ["critica", "Crítica"]]} /></Field>
          <Field label="Agrupamento"><select className="input" value={edit.digest_minutes} onChange={(e) => setEdit({ ...edit, digest_minutes: Number(e.target.value) })}><option value={0}>Imediato</option><option value={60}>Resumo horário</option><option value={1440}>Resumo diário</option></select></Field>
          <label className="check"><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} />Regra ativa</label>
        </div>
      </Modal>}
    </div>
  );
}
