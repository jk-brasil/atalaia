import { useState } from "react";
import { FileText, FileSpreadsheet, Presentation, FileDown, Trash2, Plus, CalendarClock } from "lucide-react";
import { api, useApi, useApp, useFilters, download, qs, dt, canEdit } from "../lib";
import { Card, Button, Table, Modal, Field, Seg, Note, Badge } from "../ui";
import { FilterBar } from "../FilterBar";

const FORMATS: [string, string, any][] = [["pdf", "PDF", FileText], ["xlsx", "Excel", FileSpreadsheet], ["csv", "CSV", FileDown], ["pptx", "PowerPoint", Presentation]];
const DESC: Record<string, string> = {
  executivo: "KPIs, ranking, impacto e recomendações para a diretoria.", financeiro: "Cenários, premissas, fórmulas, alocação e ROI.", competitivo: "Anunciantes, criativos e tendências.",
  geografico: "Incidência por estado e município.", anunciante: "Detalhe de um anunciante.", palavras: "Pressão e incidência por termo.", canais: "Ocorrências de parceiros por regra.",
  reincidencias: "Casos reincidentes e histórico.", acordos: "Acordos e verificação de cumprimento.", comunicacoes: "Comunicações por status e aprovador.", cobertura: "Consultas, municípios e taxa de sucesso.",
  dossie: "Dossiê de evidências com imagens, hashes, verificação de integridade e cadeia de custódia.",
};

export default function Reports() {
  const { meta, user, toast } = useApp();
  const { filters } = useFilters();
  const { data: advs } = useApi<any[]>("/advertisers");
  const { data: sched, reload } = useApi<any[]>("/report-schedules");
  const [adv, setAdv] = useState<string>("");
  const [newSched, setNewSched] = useState(false);
  const gen = (kind: string, format: string) => {
    if (["anunciante", "dossie"].includes(kind) && !adv) return toast("Selecione o anunciante", true);
    download(`/reports/${kind}${qs({ ...filters, format, advertiserId: adv || undefined })}`);
    toast("Gerando relatório…");
  };
  return (
    <>
      <div className="page-head"><div><h1>Relatórios</h1><p>Relatórios gerados a partir dos filtros atuais, em PDF, Excel, CSV ou PowerPoint. O envio agendado é restrito a destinatários autorizados (usuários da plataforma ou domínios permitidos).</p></div></div>
      <FilterBar />
      <div className="row" style={{ marginBottom: 12 }}><Field label="Anunciante (para relatório por anunciante e dossiê)"><select className="input" value={adv} onChange={(e) => setAdv(e.target.value)} style={{ minWidth: 300 }}><option value="">—</option>{(advs || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field></div>
      <div className="grid g3">{Object.entries(meta.reportKinds).map(([k, label]) => (
        <Card key={k} title={label as string}>
          <p className="faint" style={{ marginTop: 0, fontSize: 12.5, minHeight: 34 }}>{DESC[k]}</p>
          <div className="row">{FORMATS.filter(([f]) => k !== "dossie" || f === "pdf").map(([f, l, I]) => <Button key={f} size="sm" icon={<I size={14} />} onClick={() => gen(k, f)}>{l}</Button>)}</div>
        </Card>))}</div>
      <div style={{ marginTop: 18 }}>
        <Card flush title={<span className="row"><CalendarClock size={16} />Envios agendados</span>} actions={canEdit(user) && <Button size="sm" icon={<Plus size={14} />} onClick={() => setNewSched(true)}>Agendar</Button>}>
          <Table rows={sched || []} empty="Nenhum envio agendado." cols={[
            { key: "name", label: "Nome" }, { key: "kind", label: "Relatório", render: (r) => meta.reportKinds[r.kind] }, { key: "format", label: "Formato" }, { key: "frequency", label: "Frequência" },
            { key: "recipients", label: "Destinatários", render: (r) => r.recipients.join(", ") }, { key: "last_sent", label: "Último envio", render: (r) => dt(r.last_sent) }, { key: "next_at", label: "Próximo", render: (r) => dt(r.next_at) },
            { key: "x", label: "", render: (r) => canEdit(user) && <Button size="sm" tone="ghost" icon={<Trash2 size={14} />} aria-label="Excluir" onClick={async () => { await api(`/report-schedules/${r.id}`, { method: "DELETE" }); reload(); }} /> },
          ]} />
        </Card>
      </div>
      {newSched && <ScheduleModal onClose={() => setNewSched(false)} onSaved={() => { setNewSched(false); reload(); }} />}
    </>
  );
}

function ScheduleModal({ onClose, onSaved }: any) {
  const { meta, toast } = useApp();
  const { filters } = useFilters();
  const [f, setF] = useState({ name: "", kind: "executivo", format: "pdf", frequency: "semanal", recipients: "" });
  const save = async () => { await api("/report-schedules", { body: { ...f, recipients: f.recipients.split(/[,;\s]+/).filter(Boolean), filters: { ...filters, from: undefined, to: undefined } } }); toast("Agendamento criado"); onSaved(); };
  return (
    <Modal title="Agendar envio de relatório" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" disabled={!f.name || !f.recipients} onClick={save}>Agendar</Button></>}>
      <div className="stack lg">
        <Field label="Nome"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Relatório"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(meta.reportKinds).filter(([k]) => !["anunciante", "dossie"].includes(k)).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</select></Field>
        <Field label="Formato"><Seg value={f.format} onChange={(v) => setF({ ...f, format: v })} options={FORMATS.map(([v, l]) => [v, l]) as any} /></Field>
        <Field label="Frequência"><Seg value={f.frequency} onChange={(v) => setF({ ...f, frequency: v })} options={[["diario", "Diário"], ["semanal", "Semanal"], ["mensal", "Mensal"]]} /></Field>
        <Field label="Destinatários" hint="Somente e-mails de usuários cadastrados ou de domínios autorizados (Configurações) recebem o relatório."><input className="input" value={f.recipients} onChange={(e) => setF({ ...f, recipients: e.target.value })} /></Field>
        <Note>Os filtros atuais (exceto datas) são aplicados; o período é relativo à frequência.</Note>
      </div>
    </Modal>
  );
}
