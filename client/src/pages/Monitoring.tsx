import { useEffect, useState } from "react";
import { Plus, Play, Pause, Search, Calculator, CheckCircle2, XCircle, AlertTriangle, Pencil, Archive } from "lucide-react";
import { api, useApi, useApp, brl, num, pct, dt, WEEKDAYS, canEdit, useDebounced } from "../lib";
import { Card, Button, Badge, Table, Tabs, Drawer, Modal, Field, Seg, MultiSelect, Note, Loading, ErrorBox, Stat, Empty } from "../ui";

const STATUS: Record<string, [string, string]> = { active: ["Ativo", "good"], paused: ["Pausado", "warn"], draft: ["Rascunho", ""], archived: ["Arquivado", ""], suspended: ["Suspenso (orçamento)", "serious"] };
const GEO_MODES: [string, string][] = [["capitals", "Capitais"], ["priority", "Capitais + principais"], ["ufs", "Estados"], ["municipios", "Municípios"], ["national", "Nacional"]];

export default function Monitoring() {
  const [tab, setTab] = useState("monitores");
  return (
    <>
      <div className="page-head"><div><h1>Monitoramento</h1><p>Configure monitores geolocalizados, dimensione volumes e custos antes da ativação, acompanhe a fila de consultas e execute buscas sob demanda. A cobertura é sempre informada como amostral: municípios consultados ≠ todos os municípios ≠ todos os usuários.</p></div></div>
      <Tabs value={tab} onChange={setTab} tabs={[["monitores", "Monitores"], ["dimensionamento", "Calculadora de dimensionamento"], ["consultas", "Consultas executadas"], ["manual", "Consulta sob demanda"], ["fornecedores", "Fornecedores SERP"]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "monitores" && <Monitors />}
        {tab === "dimensionamento" && <SizingCalc />}
        {tab === "consultas" && <Runs />}
        {tab === "manual" && <Manual />}
        {tab === "fornecedores" && <Providers />}
      </div>
    </>
  );
}

function SizingView({ s }: { s: any }) {
  if (!s) return null;
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat label="Consultas/hora (média)" value={num(s.queriesPerHour)} />
        <Stat label="Consultas/dia" value={num(s.queriesPerDay)} />
        <Stat label="Consultas/mês" value={num(s.queriesPerMonth)} foot={`${num(s.screenshotsPerMonth)} capturas de tela`} />
        <Stat label="Custo mensal total" value={brl(s.costBRL.totalMonthly)} foot={`anual ${brl(s.costBRL.annual)}`} />
      </div>
      <table className="t"><tbody>
        <tr><td>Coleta ({s.provider}, US$ {s.providerCostPer1kUsd}/mil)</td><td className="num">{brl(s.costBRL.collection)}</td></tr>
        <tr><td>Armazenamento incremental ({num(s.storageGbPerMonth, 1)} GB/mês)</td><td className="num">{brl(s.costBRL.storage)}</td></tr>
        <tr><td>Processamento</td><td className="num">{brl(s.costBRL.processing)}</td></tr>
        <tr><td>Inteligência artificial</td><td className="num">{brl(s.costBRL.ai)}</td></tr>
        <tr><td><b>Total mensal</b></td><td className="num"><b>{brl(s.costBRL.totalMonthly)}</b></td></tr>
      </tbody></table>
      <ul className="faint" style={{ fontSize: 12, margin: 0, paddingLeft: 18 }}>{s.notes.map((n: string) => <li key={n}>{n}</li>)}<li>Câmbio usado: US$ 1 = R$ {s.fxUsdBrl}</li></ul>
    </div>
  );
}

function Monitors() {
  const { user, toast, meta } = useApp();
  const { data, error, loading, reload } = useApi<any[]>("/monitors");
  const [edit, setEdit] = useState<any>(null);
  const [confirm, setConfirm] = useState<any>(null);
  const setStatus = async (m: any, status: string, confirmSizing = false) => {
    try {
      const r = await api(`/monitors/${m.id}/status`, { body: { status, confirmSizing } });
      if (r.needsConfirmation) { setConfirm({ m, sizing: r.sizing }); return; }
      toast(status === "active" ? "Monitor ativado" : "Monitor atualizado"); setConfirm(null); reload();
    } catch (e: any) { toast(e.message, true); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  return (
    <div className="stack lg">
      <div className="row between"><span className="faint">{data!.filter((m) => m.status === "active").length} monitor(es) ativo(s)</span>{canEdit(user) && <Button tone="primary" icon={<Plus size={16} />} onClick={() => setEdit({})}>Novo monitor</Button>}</div>
      {data!.filter((m) => m.status !== "archived").map((m) => {
        const prov = meta.providers.find((p: any) => p.id === m.provider);
        return (
          <Card key={m.id} title={<span className="row">{m.name}<Badge tone={STATUS[m.status]?.[1]}>{STATUS[m.status]?.[0] || m.status}</Badge>{m.provider === "demo" && <Badge tone="warn">dados sintéticos</Badge>}</span>}
            actions={canEdit(user) && <>
              {m.status !== "active" ? <Button size="sm" tone="primary" icon={<Play size={14} />} onClick={() => setStatus(m, "active")}>Ativar</Button> : <Button size="sm" icon={<Pause size={14} />} onClick={() => setStatus(m, "paused")}>Pausar</Button>}
              <Button size="sm" icon={<Pencil size={14} />} onClick={() => setEdit(m)}>Editar</Button>
              <Button size="sm" tone="ghost" icon={<Archive size={14} />} onClick={async () => { if (confirm_("Arquivar este monitor?")) { await api(`/monitors/${m.id}`, { method: "DELETE" }); reload(); } }} aria-label="Arquivar" />
            </>}>
            <div className="grid g4">
              <dl className="kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                <dt>Fornecedor</dt><dd>{prov?.label || m.provider} {prov && !prov.configured && <Badge tone="serious">sem credenciais</Badge>}</dd>
                <dt>Escopo</dt><dd>{GEO_MODES.find(([v]) => v === m.geo.mode)?.[1]} — {num(m.sizing.universe)} municípios{m.geo.samplePerRun ? ` (amostra rotativa de ${m.geo.samplePerRun}/rodada)` : ""}</dd>
                <dt>Palavras</dt><dd>{m.keyword_ids.length}</dd>
                <dt>Dispositivos</dt><dd>{m.devices.join(", ")}</dd>
              </dl>
              <dl className="kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                <dt>Frequência</dt><dd>a cada {m.frequency_minutes} min</dd>
                <dt>Dias</dt><dd>{m.days.length === 7 ? "todos" : m.days.map((d: number) => WEEKDAYS[d]).join(", ")}</dd>
                <dt>Horários</dt><dd>{m.hours.length ? m.hours.map((h: number) => `${h}h`).join(", ") : "24 horas"}</dd>
                <dt>Intensificação</dt><dd>{m.intensify.length ? m.intensify.map((r: any) => `×${r.multiplier} ${r.ufs?.join("/") || ""} ${r.hours?.length ? r.hours[0] + "h–" + r.hours[r.hours.length - 1] + "h" : ""}`).join("; ") : "—"}</dd>
              </dl>
              <dl className="kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                <dt>Últimos 30 dias</dt><dd>{num(m.stats.n)} consultas</dd>
                <dt>Sucesso</dt><dd>{m.stats.n ? pct(m.stats.done / m.stats.n) : "—"} ({m.stats.failed || 0} falhas)</dd>
                <dt>Na fila</dt><dd>{m.stats.queued || 0}</dd>
                <dt>Última rodada</dt><dd>{dt(m.last_run_at)}</dd>
              </dl>
              <dl className="kv" style={{ gridTemplateColumns: "120px 1fr" }}>
                <dt>Projeção/mês</dt><dd>{num(m.sizing.queriesPerMonth)} consultas</dd>
                <dt>Custo projetado</dt><dd>{brl(m.sizing.costBRL.totalMonthly)}/mês</dd>
                <dt>Orçamento</dt><dd>{brl(m.budget_daily)}/dia · {brl(m.budget_monthly)}/mês</dd>
                <dt>Custo real 30d</dt><dd>US$ {num(m.stats.cost || 0, 2)}</dd>
              </dl>
            </div>
          </Card>);
      })}
      {!data!.length && <Empty>Nenhum monitor configurado.</Empty>}
      {edit && <MonitorEditor m={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {confirm && <Modal title="Confirmar ativação e custos" onClose={() => setConfirm(null)} footer={<><Button onClick={() => setConfirm(null)}>Cancelar</Button><Button tone="primary" onClick={() => setStatus(confirm.m, "active", true)}>Confirmo o volume e o custo estimados</Button></>}>
        <Note tone="warn">A ativação inicia consultas recorrentes com custo no fornecedor <b>{confirm.m.provider}</b>. Revise o dimensionamento abaixo. Limites de orçamento suspendem automaticamente a coleta.</Note>
        <div style={{ marginTop: 12 }}><SizingView s={confirm.sizing} /></div>
      </Modal>}
    </div>
  );
}
const confirm_ = (m: string) => window.confirm(m);

function MonitorEditor({ m, onClose, onSaved }: { m: any; onClose: () => void; onSaved: () => void }) {
  const { meta, toast } = useApp();
  const [f, setF] = useState<any>(() => ({ name: m.name || "", provider: m.provider || "dataforseo", keyword_ids: m.keyword_ids || meta.keywords.filter((k: any) => k.status === "active").map((k: any) => k.id), geo: m.geo || { mode: "priority" }, devices: m.devices || ["desktop", "mobile"], frequency_minutes: m.frequency_minutes || 60, days: m.days || [0, 1, 2, 3, 4, 5, 6], hours: m.hours || [], priority: m.priority || 3, budget_daily: m.budget_daily || "", budget_monthly: m.budget_monthly || "", intensify: m.intensify || [], capture_screenshot: m.capture_screenshot || "ads_only" }));
  const [sizing, setSizing] = useState<any>(null);
  const [munQ, setMunQ] = useState(""); const dq = useDebounced(munQ);
  const [munRes, setMunRes] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (p: any) => setF({ ...f, ...p });
  const setGeo = (p: any) => set({ geo: { ...f.geo, ...p } });
  const fk = JSON.stringify([f.geo, f.keyword_ids, f.devices, f.frequency_minutes, f.hours, f.days, f.provider]);
  useEffect(() => { api("/monitors/sizing", { body: f }).then(setSizing).catch(() => {}); }, [fk]);
  useEffect(() => { if (dq.length >= 2) api(`/geo/municipalities?q=${encodeURIComponent(dq)}`).then(setMunRes); else setMunRes([]); }, [dq]);
  const save = async () => {
    if (!f.name.trim()) return toast("Informe o nome", true);
    setBusy(true);
    try { if (m.id) await api(`/monitors/${m.id}`, { method: "PUT", body: f }); else await api("/monitors", { body: f }); toast("Monitor salvo (ativação exige confirmação de custos)"); onSaved(); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const intens = f.intensify[0] || null;
  return (
    <Drawer wide title={m.id ? `Editar monitor #${m.id}` : "Novo monitor"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" loading={busy} onClick={save}>Salvar</Button></>}>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack lg">
          <Field label="Nome"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Senior ERP — Sul, horário comercial" /></Field>
          <Field label="Fornecedor SERP" hint="Fornecedores sem credenciais não podem ser ativados.">
            <select className="input" value={f.provider} onChange={(e) => set({ provider: e.target.value })}>{meta.providers.map((p: any) => <option key={p.id} value={p.id} disabled={meta.plan?.freeMode && p.paid && !p.freeTier}>{p.label}{meta.plan?.freeMode && p.paid ? (p.freeTier ? " — plano gratuito (cota)" : " — bloqueado (modo sem custo)") : p.configured ? "" : " — sem credenciais"}</option>)}</select>
            {f.provider === "assistida" && <Note>Coleta assistida: não há agenda automática. As palavras deste monitor viram o roteiro do dia na extensão dos colaboradores; frequência e escopo servem apenas como meta.</Note>}
          </Field>
          <Field label={`Palavras-chave (${f.keyword_ids.length})`}><MultiSelect label="Selecionar" searchable options={meta.keywords.map((k: any) => ({ value: k.id, label: k.term }))} value={f.keyword_ids} onChange={(v) => set({ keyword_ids: v })} /></Field>
          <Field label="Abrangência geográfica"><Seg value={f.geo.mode} onChange={(v) => setGeo({ mode: v })} options={GEO_MODES as any} /></Field>
          {f.geo.mode === "ufs" && <MultiSelect label="Estados" searchable options={meta.states.map((s: any) => ({ value: s.uf, label: `${s.uf} — ${s.name}` }))} value={f.geo.ufs || []} onChange={(v) => setGeo({ ufs: v })} />}
          {f.geo.mode === "municipios" && <div className="stack">
            <div className="row"><Search size={14} /><input className="input" placeholder="Buscar município ou código IBGE" value={munQ} onChange={(e) => setMunQ(e.target.value)} /></div>
            {munRes.length > 0 && <div className="card" style={{ maxHeight: 180, overflow: "auto" }}>{munRes.map((x) => <div key={x.ibge} className="pop-item" onClick={() => setGeo({ municipios: [...new Set([...(f.geo.municipios || []), x.ibge])] })}>{x.name}/{x.uf} <span className="faint">{x.ibge}</span></div>)}</div>}
            <div className="row">{(f.geo.municipios || []).map((i: number) => <span key={i} className="chip" onClick={() => setGeo({ municipios: f.geo.municipios.filter((x: number) => x !== i) })}>{i} ✕</span>)}</div>
          </div>}
          <Field label="Regiões (opcional)"><MultiSelect label="Todas" options={meta.regions.map((r: string) => ({ value: r, label: r }))} value={f.geo.regions || []} onChange={(v) => setGeo({ regions: v })} /></Field>
          <Field label="Amostra rotativa por rodada" hint="Vazio = todos os municípios do escopo a cada rodada. Com amostra, a rotação estratificada por UF cobre o universo ao longo do tempo."><input className="input" type="number" min={1} value={f.geo.samplePerRun || ""} onChange={(e) => setGeo({ samplePerRun: e.target.value ? Number(e.target.value) : undefined })} /></Field>
        </div>
        <div className="stack lg">
          <Field label="Dispositivos"><MultiSelect label="Dispositivos" options={[{ value: "desktop", label: "Desktop" }, { value: "mobile", label: "Mobile" }]} value={f.devices} onChange={(v) => set({ devices: v })} /></Field>
          <Field label="Frequência"><select className="input" value={f.frequency_minutes} onChange={(e) => set({ frequency_minutes: Number(e.target.value) })}>{[15, 30, 60, 120, 180, 240, 360, 720, 1440].map((x) => <option key={x} value={x}>{x < 60 ? `${x} minutos` : x === 1440 ? "1 vez ao dia" : `a cada ${x / 60} h`}</option>)}</select></Field>
          <Field label="Dias da semana"><div className="row">{WEEKDAYS.map((w, i) => <label key={w} className="check"><input type="checkbox" checked={f.days.includes(i)} onChange={(e) => set({ days: e.target.checked ? [...f.days, i].sort() : f.days.filter((d: number) => d !== i) })} />{w}</label>)}</div></Field>
          <Field label="Horários (hora local do município)" hint="Nenhum selecionado = 24 h."><div className="row" style={{ gap: 4 }}>{Array.from({ length: 24 }, (_, h) => <span key={h} className="chip" style={f.hours.includes(h) ? { background: "var(--brand)", color: "var(--brand-ink)" } : undefined} onClick={() => set({ hours: f.hours.includes(h) ? f.hours.filter((x: number) => x !== h) : [...f.hours, h].sort((a: number, b: number) => a - b) })}>{h}</span>)}</div></Field>
          <div className="grid g2">
            <Field label="Orçamento diário (R$)"><input className="input" type="number" value={f.budget_daily} onChange={(e) => set({ budget_daily: e.target.value ? Number(e.target.value) : "" })} /></Field>
            <Field label="Orçamento mensal (R$)"><input className="input" type="number" value={f.budget_monthly} onChange={(e) => set({ budget_monthly: e.target.value ? Number(e.target.value) : "" })} /></Field>
          </div>
          <Field label="Intensificação automática" hint="Multiplica a amostra em horários/estados críticos.">
            <div className="row">
              <label className="check"><input type="checkbox" checked={!!intens} onChange={(e) => set({ intensify: e.target.checked ? [{ hours: [8, 9, 10, 11, 14, 15, 16, 17], multiplier: 1.5, ufs: [] }] : [] })} />Ativar</label>
              {intens && <>
                <select className="input sm" value={intens.multiplier} onChange={(e) => set({ intensify: [{ ...intens, multiplier: Number(e.target.value) }] })}>{[1.5, 2, 3].map((x) => <option key={x} value={x}>×{x}</option>)}</select>
                <MultiSelect label="UFs" options={meta.states.map((s: any) => ({ value: s.uf, label: s.uf }))} value={intens.ufs || []} onChange={(v) => set({ intensify: [{ ...intens, ufs: v }] })} />
              </>}
            </div>
          </Field>
          <Field label="Captura de tela"><Seg value={f.capture_screenshot} onChange={(v) => set({ capture_screenshot: v })} options={[["ads_only", "Somente com anúncio de terceiro"], ["always", "Sempre"], ["never", "Nunca"]]} /></Field>
          <Card title={<span className="row"><Calculator size={16} />Dimensionamento</span>} sub="atualiza em tempo real">
            {sizing ? <><p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>{num(sizing.universe)} municípios no escopo · {num(sizing.locationsPerRun)} por rodada · {sizing.runsPerDay} rodadas/dia</p><SizingView s={sizing} /></> : <Loading rows={3} />}
          </Card>
        </div>
      </div>
    </Drawer>
  );
}

function SizingCalc() {
  const { meta } = useApp();
  const [provider, setProvider] = useState("dataforseo");
  const [kw, setKw] = useState(10);
  const { data } = useApi(`/sizing/scenarios?keywords=${kw}&provider=${provider}`, [kw, provider]);
  const [custom, setCustom] = useState({ keywords: 10, locations: 600, devices: 2, runsPerDay: 12 });
  const [res, setRes] = useState<any>(null);
  useEffect(() => { api("/sizing", { body: { ...custom, provider } }).then(setRes); }, [JSON.stringify(custom), provider]);
  return (
    <div className="stack lg">
      <div className="row"><Field label="Fornecedor"><select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>{meta.providers.map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field label="Palavras-chave"><input className="input" type="number" min={1} value={kw} onChange={(e) => setKw(Math.max(1, Number(e.target.value)))} /></Field></div>
      {data && <>
        <Note>Referência solicitada: {num(meta.municipalityCount)} municípios (base IBGE atual) × 10 palavras × 2 dispositivos × 24 consultas/dia ≈ <b>{num(data.base.queriesPerMonth)}</b> consultas/mês — custo estimado de <b>{brl(data.base.costBRL.totalMonthly)}/mês</b> ({brl(data.base.costBRL.annual)}/ano) no fornecedor selecionado.</Note>
        <div className="grid g4">{data.presets.map((p: any) => (
          <Card key={p.id} title={p.label}>
            <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>{p.desc}</p>
            <dl className="kv" style={{ gridTemplateColumns: "1fr auto" }}>
              <dt>Municípios/rodada</dt><dd className="num">{num(p.locations)}</dd>
              <dt>Consultas/hora</dt><dd className="num">{num(p.queriesPerHour)}</dd>
              <dt>Consultas/dia</dt><dd className="num">{num(p.queriesPerDay)}</dd>
              <dt>Consultas/mês</dt><dd className="num">{num(p.queriesPerMonth)}</dd>
              <dt>Coleta</dt><dd className="num">{brl(p.costBRL.collection)}</dd>
              <dt>Armazenamento</dt><dd className="num">{brl(p.costBRL.storage)}</dd>
              <dt>Processamento</dt><dd className="num">{brl(p.costBRL.processing)}</dd>
              <dt>IA</dt><dd className="num">{brl(p.costBRL.ai)}</dd>
              <dt><b>Total/mês</b></dt><dd className="num"><b>{brl(p.costBRL.totalMonthly)}</b></dd>
              <dt>Total/ano</dt><dd className="num">{brl(p.costBRL.annual)}</dd>
            </dl>
          </Card>))}</div>
      </>}
      <Card title="Cenário personalizado">
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div className="grid g2">
            <Field label="Palavras-chave"><input className="input" type="number" value={custom.keywords} onChange={(e) => setCustom({ ...custom, keywords: Number(e.target.value) })} /></Field>
            <Field label="Municípios por rodada"><input className="input" type="number" value={custom.locations} onChange={(e) => setCustom({ ...custom, locations: Number(e.target.value) })} /></Field>
            <Field label="Dispositivos"><select className="input" value={custom.devices} onChange={(e) => setCustom({ ...custom, devices: Number(e.target.value) })}><option value={1}>1</option><option value={2}>2</option></select></Field>
            <Field label="Rodadas por dia"><input className="input" type="number" value={custom.runsPerDay} onChange={(e) => setCustom({ ...custom, runsPerDay: Number(e.target.value) })} /></Field>
          </div>
          <SizingView s={res} />
        </div>
      </Card>
    </div>
  );
}

function Runs() {
  const [status, setStatus] = useState("");
  const { data, loading, reload } = useApi<any[]>(`/runs?limit=300${status ? `&status=${status}` : ""}`, [status]);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Card title="Consultas executadas" sub="últimas 300" actions={<><Seg value={status} onChange={setStatus} options={[["", "Todas"], ["done", "Concluídas"], ["failed", "Falhas"], ["queued", "Na fila"]]} /><Button size="sm" onClick={reload}>Atualizar</Button></>} flush>
      {loading && !data ? <Loading /> : <Table id="runs" rows={data || []} onRow={(r) => setOpen(r.id)} maxHeight={620} cols={[
        { key: "id", label: "#", num: true },
        { key: "finished_at", label: "Concluída", render: (r) => dt(r.finished_at || r.scheduled_for, r.tz) },
        { key: "term", label: "Termo" },
        { key: "municipality", label: "Município", render: (r) => `${r.municipality}/${r.uf}` },
        { key: "device", label: "Disp." },
        { key: "provider", label: "Fornecedor", render: (r) => <>{r.provider}{r.is_demo ? <Badge tone="warn">demo</Badge> : null}</> },
        { key: "status", label: "Status", render: (r) => <Badge tone={r.status === "done" ? "good" : r.status === "failed" ? "crit" : ""}>{r.status}</Badge> },
        { key: "capture_status", label: "Captura", render: (r) => r.capture_status === "incompleta" ? <Badge tone="warn">incompleta</Badge> : r.capture_status || "—" },
        { key: "ads_count", label: "Anúncios", num: true },
        { key: "brand_position", label: "Pos. marca", num: true },
        { key: "attempts", label: "Tent.", num: true },
        { key: "error", label: "Erro", hidden: true, className: "wrap" },
      ]} />}
      {open && <RunDrawer id={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

export function RunDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, loading } = useApi(`/runs/${id}`, [id]);
  return (
    <Drawer wide title={`Consulta #${id}`} onClose={onClose}>
      {loading || !data ? <Loading /> : <div className="stack lg">
        {data.run.is_demo ? <Note tone="warn">Consulta de demonstração — resultado sintético, não é evidência.</Note> : null}
        <dl className="kv">
          <dt>Termo</dt><dd>{data.run.term}</dd>
          <dt>Local solicitado</dt><dd>{data.run.requested_location || `${data.run.municipality}/${data.run.uf}`}</dd>
          <dt>Local observado/validado</dt><dd>{data.run.observed_location || "não informado pelo fornecedor"}</dd>
          <dt>Dispositivo</dt><dd>{data.run.device}</dd>
          <dt>Fornecedor / requisição</dt><dd className="mono">{data.run.provider} · {data.run.provider_request_id || "—"}</dd>
          <dt>Horário</dt><dd>{dt(data.run.finished_at, data.run.tz)} ({data.run.tz}) · local {data.run.local_hour}h</dd>
          <dt>Status</dt><dd>{data.run.status} · captura {data.run.capture_status || "—"} · tentativas {data.run.attempts}</dd>
          <dt>Presença da marca</dt><dd>{data.run.brand_present ? `sim, posição ${data.run.brand_position}` : "não"}</dd>
          {data.run.error && <><dt>Erro</dt><dd>{data.run.error}</dd></>}
        </dl>
        <Card title={`Anúncios (${data.ads.length})`} flush>
          <Table rows={data.ads} cols={[{ key: "position", label: "Pos.", num: true }, { key: "block", label: "Bloco" }, { key: "advertiser", label: "Anunciante" }, { key: "domain", label: "Domínio" }, { key: "title", label: "Título", className: "wrap" }, { key: "partner_status", label: "Status" }]} />
        </Card>
        <Card title="Evidências">
          <div className="stack">{data.evidence.map((e: any) => <a key={e.id} href={`/evidencias?id=${e.id}`} className="row"><Badge>{e.kind}</Badge><span className="mono" style={{ fontSize: 12 }}>{e.uid}</span>{e.synthetic ? <Badge tone="warn">sintética</Badge> : null}</a>)}</div>
        </Card>
      </div>}
    </Drawer>
  );
}

function Manual() {
  const { meta, toast, user } = useApp();
  const [term, setTerm] = useState(meta.keywords[0]?.term || "");
  const [mun, setMun] = useState<any>(null); const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [res, setRes] = useState<any[]>([]);
  const [devices, setDevices] = useState<string[]>(["desktop"]);
  const [provider, setProvider] = useState(meta.providers.find((p: any) => p.configured && p.id !== "demo")?.id || "demo");
  const [out, setOut] = useState<any[] | null>(null); const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { if (dq.length >= 2) api(`/geo/municipalities?q=${encodeURIComponent(dq)}`).then(setRes); else setRes([]); }, [dq]);
  const run = async () => {
    if (!mun) return toast("Selecione o município", true);
    setBusy(true); setOut(null);
    try { setOut(await api("/runs/manual", { body: { term, ibge: mun.ibge, devices, provider } })); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  if (!canEdit(user)) return <Note>Seu perfil não permite executar consultas.</Note>;
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title="Consulta sob demanda" sub="executa imediatamente e registra evidências">
        <div className="stack lg">
          <Field label="Termo"><input className="input" list="kwlist" value={term} onChange={(e) => setTerm(e.target.value)} /><datalist id="kwlist">{meta.keywords.map((k: any) => <option key={k.id} value={k.term} />)}</datalist></Field>
          <Field label="Município">
            {mun ? <div className="row"><b>{mun.name}/{mun.uf}</b><span className="faint">IBGE {mun.ibge} · {mun.tz}</span><Button size="sm" tone="ghost" onClick={() => setMun(null)}>trocar</Button></div> : <>
              <input className="input" placeholder="Digite o nome do município" value={q} onChange={(e) => setQ(e.target.value)} />
              {res.length > 0 && <div className="card" style={{ maxHeight: 200, overflow: "auto", marginTop: 4 }}>{res.map((x) => <div key={x.ibge} className="pop-item" onClick={() => { setMun(x); setRes([]); }}>{x.name}/{x.uf} <span className="faint">{x.ibge}</span></div>)}</div>}</>}
          </Field>
          <Field label="Dispositivos"><MultiSelect label="Dispositivos" options={[{ value: "desktop", label: "Desktop" }, { value: "mobile", label: "Mobile" }]} value={devices} onChange={setDevices} /></Field>
          <Field label="Fornecedor"><select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>{meta.providers.filter((p: any) => p.id !== "assistida").map((p: any) => <option key={p.id} value={p.id} disabled={!p.configured || (meta.plan?.freeMode && p.paid && !p.freeTier)}>{p.label}{meta.plan?.freeMode && p.paid ? (p.freeTier ? " — plano gratuito (cota)" : " — bloqueado (modo sem custo)") : p.configured ? "" : " — sem credenciais"}</option>)}</select></Field>
          {provider === "demo" && <Note tone="warn">O fornecedor de demonstração gera resultados sintéticos. Para busca real, configure credenciais de um fornecedor SERP.</Note>}
          <Button tone="primary" icon={<Play size={16} />} loading={busy} onClick={run}>Executar consulta</Button>
        </div>
      </Card>
      <Card title="Resultado">
        {!out ? <Empty>Execute uma consulta para ver o resultado.</Empty> : <div className="stack">{out.map((r: any) => r && (
          <div key={r.id} className="row between card" style={{ padding: 12 }}>
            <div className="row">{r.status === "done" ? <CheckCircle2 size={18} color="var(--good)" /> : r.status === "failed" ? <XCircle size={18} color="var(--crit)" /> : <AlertTriangle size={18} />}<b>#{r.id}</b>{r.device}<span className="faint">{r.ads_count ?? 0} anúncios · {r.error || r.capture_status || ""}</span></div>
            <Button size="sm" onClick={() => setOpen(r.id)}>Detalhes</Button>
          </div>))}</div>}
      </Card>
      {open && <RunDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Providers() {
  const { meta } = useApp();
  const ROWS: [string, string][] = [["cityLevel", "Geolocalização municipal"], ["mobile", "Mobile"], ["originalScreenshot", "Screenshot original"], ["rawHtml", "HTML original"], ["adRects", "Coordenadas dos anúncios"]];
  return (
    <div className="stack lg">
      <Note>Somente fornecedores com termos de uso compatíveis são integrados. A plataforma não utiliza evasão de CAPTCHA, rotação de IPs para contornar bloqueios ou raspagem direta do Google. Credenciais são definidas por variáveis de ambiente no servidor (ver README).</Note>
      <Card title="Comparativo de capacidades" flush>
        <table className="t"><thead><tr><th>Capacidade</th>{meta.providers.map((p: any) => <th key={p.id}>{p.label}</th>)}</tr></thead>
          <tbody>
            <tr><td>Credenciais configuradas</td>{meta.providers.map((p: any) => <td key={p.id}>{p.configured ? <Badge tone="good">sim</Badge> : <Badge tone="serious">não</Badge>}</td>)}</tr>
            {ROWS.map(([k, l]) => <tr key={k}><td>{l}</td>{meta.providers.map((p: any) => <td key={p.id}>{p.capabilities[k] ? <CheckCircle2 size={16} color="var(--good)" aria-label="sim" /> : <XCircle size={16} color="var(--text-3)" aria-label="não" />}</td>)}</tr>)}
            <tr><td>Observações</td>{meta.providers.map((p: any) => <td key={p.id} className="wrap" style={{ fontSize: 12 }}>{p.capabilities.notes}</td>)}</tr>
          </tbody></table>
      </Card>
    </div>
  );
}
