import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { api, useApi, useApp, dt, num, canEdit } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Drawer, Field, Tabs, ScoreBadge } from "../ui";

const AG_TONE: Record<string, string> = { ativo: "good", possivel_descumprimento: "crit", descumprido: "crit", encerrado: "", suspenso: "warn" };
const AG_LABEL: Record<string, string> = { ativo: "Ativo", possivel_descumprimento: "Possível descumprimento", descumprido: "Descumprido", encerrado: "Encerrado", suspenso: "Suspenso" };

export default function Agreements() {
  const { meta } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState("acordos");
  const { data, loading, reload } = useApi<any[]>("/agreements");
  const { data: cases } = useApi<any[]>("/cases");
  const [open, setOpen] = useState<any>(null);
  const recurrences = (cases || []).filter((c) => c.recurrence);
  const breaches = (data || []).filter((a) => a.status === "possivel_descumprimento");
  return (
    <>
      <div className="page-head"><div><h1>Acordos e reincidências</h1><p>Acordos registrados com anunciantes e verificação contínua de cumprimento. Nova aparição após o acordo gera alerta de possível descumprimento para revisão humana — nunca uma conclusão automática.</p></div></div>
      {breaches.length > 0 && <Note tone="crit" icon={<AlertTriangle size={16} />}>{breaches.length} acordo(s) com possível descumprimento: {breaches.map((b) => b.advertiser).join(", ")}.</Note>}
      <Tabs value={tab} onChange={setTab} tabs={[["acordos", `Acordos (${data?.length ?? 0})`], ["reincidencias", `Reincidências (${recurrences.length})`]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "acordos" && <Card flush>{loading && !data ? <Loading /> : <Table id="agreements" rows={data || []} onRow={setOpen} empty="Nenhum acordo registrado. Registre acordos a partir de um caso." cols={[
          { key: "advertiser", label: "Anunciante", render: (r) => <b>{r.advertiser}</b> },
          { key: "status", label: "Status", render: (r) => <Badge tone={AG_TONE[r.status]}>{AG_LABEL[r.status] || r.status}</Badge> },
          { key: "signed_at", label: "Assinado", render: (r) => dt(r.signed_at) },
          { key: "deadline", label: "Prazo", render: (r) => r.deadline || "—" },
          { key: "keywords", label: "Termos", render: (r) => r.keywords.length ? r.keywords.join(", ") : "todos" },
          { key: "territories", label: "Territórios", render: (r) => r.territories.length ? r.territories.join(", ") : "Brasil" },
          { key: "occurrencesBefore30d", label: "Ocorr. 30d antes", num: true },
          { key: "occurrencesAfter", label: "Ocorr. após", num: true, render: (r) => r.occurrencesAfter ? <b style={{ color: "var(--crit)" }}>{r.occurrencesAfter}</b> : 0 },
        ]} />}</Card>}
        {tab === "reincidencias" && <Card flush><Table rows={recurrences} onRow={(r) => nav(`/casos?id=${r.id}`)} empty="Nenhuma reincidência." cols={[
          { key: "id", label: "Caso" }, { key: "advertiser", label: "Anunciante" }, { key: "score", label: "Score", render: (r) => <ScoreBadge score={r.score} level={r.score_level} /> },
          { key: "status", label: "Status", render: (r) => meta.caseStatus[r.status] }, { key: "opened_at", label: "Reaberto", render: (r) => dt(r.opened_at) }, { key: "last_kind", label: "Última comunicação", render: (r) => meta.commKinds[r.last_kind]?.label || "—" },
        ]} /></Card>}
      </div>
      {open && <AgreementDrawer a={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function AgreementDrawer({ a, onClose, onSaved }: any) {
  const { user, toast } = useApp();
  const nav = useNavigate();
  const [status, setStatus] = useState(a.status);
  const [log, setLog] = useState("");
  const save = async () => { await api(`/agreements/${a.id}`, { method: "PUT", body: { status, logEntry: log || undefined, commitments: a.commitments, deadline: a.deadline, conditions: a.conditions } }); toast("Acordo atualizado"); onSaved(); };
  const delta = a.occurrencesBefore30d ? (a.occurrencesAfter - a.occurrencesBefore30d) / a.occurrencesBefore30d : null;
  return (
    <Drawer title={`Acordo #${a.id} — ${a.advertiser}`} onClose={onClose} footer={canEdit(user) && <><Button onClick={() => nav(`/anunciantes/${a.advertiser_id}`)}>Anunciante</Button><Button tone="primary" onClick={save}>Salvar</Button></>}>
      <div className="stack lg">
        <div className="grid g2">
          <div className="card stat"><div className="label">30 dias antes</div><div className="value">{num(a.occurrencesBefore30d)}</div><div className="foot">ocorrências</div></div>
          <div className="card stat"><div className="label">Após o acordo</div><div className="value">{num(a.occurrencesAfter)}</div><div className="foot">{delta !== null ? `${delta <= 0 ? "redução" : "aumento"} de ${Math.abs(Math.round(delta * 100))}%` : "—"}</div></div>
        </div>
        <dl className="kv">
          <dt>Assinado em</dt><dd>{dt(a.signed_at)}</dd><dt>Prazo</dt><dd>{a.deadline || "—"}</dd><dt>Responsáveis</dt><dd>{a.responsible.join(", ") || "—"}</dd>
          <dt>Compromissos</dt><dd>{a.commitments}</dd><dt>Condições</dt><dd>{a.conditions || "—"}</dd><dt>Documentos</dt><dd>{a.documents.join(", ") || "—"}</dd>
          <dt>Caso vinculado</dt><dd>{a.case_id ? <a style={{ cursor: "pointer" }} onClick={() => nav(`/casos?id=${a.case_id}`)}>#{a.case_id}</a> : "—"}</dd>
        </dl>
        {canEdit(user) && <>
          <Field label="Status"><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>{Object.entries(AG_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Registrar evento de negociação"><textarea className="textarea" rows={2} value={log} onChange={(e) => setLog(e.target.value)} /></Field>
        </>}
        <Card title="Histórico de negociação"><div className="timeline">{a.negotiation_log.map((l: any, i: number) => <div key={i} className="tl-item"><b style={{ fontSize: 13 }}>{l.event}</b> <span className="faint">· {l.user || "sistema"} · {dt(l.at)}</span></div>)}</div></Card>
      </div>
    </Drawer>
  );
}
