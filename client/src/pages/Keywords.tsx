import { useMemo, useState } from "react";
import { Plus, Upload, Download, Sparkles, Check, X, Pause, Play, Trash2 } from "lucide-react";
import { api, useApi, useApp, brl, pct, num, canEdit, download } from "../lib";
import { Card, Button, Badge, Table, Modal, Field, Seg, Note, Loading, ErrorBox, Tabs } from "../ui";

const INTENTS: [string, string][] = [["institucional", "Institucional"], ["produto", "Produto"], ["comercial", "Comercial"], ["transacional", "Transacional"], ["comparativa", "Comparativa"], ["navegacional", "Navegacional"]];
const ST: Record<string, [string, string]> = { active: ["Ativa", "good"], paused: ["Pausada", "warn"], suggested: ["Sugestão IA", "info"], rejected: ["Rejeitada", ""] };

export default function Keywords() {
  const { user, meta, toast, reloadMeta } = useApp();
  const { data, error, loading, reload } = useApi<any[]>("/keywords");
  const [tab, setTab] = useState("ativas");
  const [sel, setSel] = useState<number[]>([]);
  const [modal, setModal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const rows = useMemo(() => (data || []).filter((k) => (tab === "sugestoes" ? k.status === "suggested" : tab === "ativas" ? ["active", "paused"].includes(k.status) : k.status === "rejected")).filter((k) => !q || k.term.toLowerCase().includes(q.toLowerCase())), [data, tab, q]);
  const bulk = async (action: string, list = sel) => {
    if (!list.length) return;
    if (action === "delete" && !confirm(`Excluir ${list.length} palavra(s)?`)) return;
    await api("/keywords/bulk", { body: { ids: list, action } }); setSel([]); reload(); reloadMeta();
    toast(action === "activate" ? "Palavras ativadas (aprovação registrada na auditoria)" : "Atualizado");
  };
  const suggest = async () => {
    setBusy(true);
    try { const r = await api("/keywords/suggest", { body: {} }); toast(`${r.created} sugestões geradas — custo estimado de ${brl(r.estMonthlyCostPerTerm)}/mês por termo. Revise antes de ativar.`); setTab("sugestoes"); reload(); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const edit = async (k: any, p: any) => { await api(`/keywords/${k.id}`, { method: "PUT", body: { ...k, ...p } }); reload(); reloadMeta(); };
  const suggestedCost = rows.filter((r) => sel.includes(r.id)).reduce((a, r) => a + (r.est_monthly_cost || 0), 0);
  const counts = { ativas: (data || []).filter((k) => ["active", "paused"].includes(k.status)).length, sugestoes: (data || []).filter((k) => k.status === "suggested").length };
  return (
    <>
      <div className="page-head">
        <div><h1>Palavras-chave</h1><p>Termos monitorados, organizados por produto, grupo e intenção. Sugestões automáticas exigem aprovação humana e exibem a estimativa de custo de monitoramento antes da ativação.</p></div>
        {canEdit(user) && <div className="row">
          <Button icon={<Download size={16} />} onClick={() => download("/keywords/export.csv")}>Exportar CSV</Button>
          <Button icon={<Upload size={16} />} onClick={() => setModal("import")}>Importar</Button>
          <Button icon={<Sparkles size={16} />} loading={busy} onClick={suggest}>Sugerir variações</Button>
          <Button tone="primary" icon={<Plus size={16} />} onClick={() => setModal("new")}>Adicionar</Button>
        </div>}
      </div>
      <Tabs value={tab} onChange={(t) => { setTab(t); setSel([]); }} tabs={[["ativas", <>Monitoradas <span className="faint">{counts.ativas}</span></>], ["sugestoes", <>Sugestões pendentes {counts.sugestoes ? <Badge tone="info">{counts.sugestoes}</Badge> : null}</>], ["rejeitadas", "Rejeitadas"]]} />
      <div style={{ marginTop: 14 }}>
        {error && <ErrorBox error={error} retry={reload} />}
        {tab === "sugestoes" && <Note>Sugestões geradas por regras (erros de digitação, combinações, comparativos, intenções de produto) e, se habilitado, por IA. <b>Nenhuma é monitorada sem aprovação.</b> Custo estimado = consultas/mês no escopo padrão × preço do fornecedor.</Note>}
        <Card flush title={<input className="input sm" placeholder="Filtrar termos…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />}
          actions={sel.length > 0 && canEdit(user) && <>
            <span className="faint">{sel.length} selecionada(s){tab === "sugestoes" && ` · custo estimado ${brl(suggestedCost)}/mês`}</span>
            {tab === "sugestoes" ? <><Button size="sm" tone="primary" icon={<Check size={14} />} onClick={() => bulk("activate")}>Aprovar e monitorar</Button><Button size="sm" icon={<X size={14} />} onClick={() => bulk("reject")}>Rejeitar</Button></> :
              <><Button size="sm" icon={<Play size={14} />} onClick={() => bulk("activate")}>Ativar</Button><Button size="sm" icon={<Pause size={14} />} onClick={() => bulk("pause")}>Pausar</Button><Button size="sm" tone="danger" icon={<Trash2 size={14} />} onClick={() => bulk("delete")}>Excluir</Button></>}
          </>}>
          {loading && !data ? <Loading /> : <Table id={`kw-${tab}`} rows={rows} maxHeight={640} cols={[
            { key: "sel", label: <input type="checkbox" aria-label="Selecionar todas" checked={rows.length > 0 && sel.length === rows.length} onChange={(e) => setSel(e.target.checked ? rows.map((r) => r.id) : [])} />, render: (r) => <input type="checkbox" aria-label={`Selecionar ${r.term}`} checked={sel.includes(r.id)} onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} onClick={(e) => e.stopPropagation()} />, width: 32 },
            { key: "term", label: "Termo", render: (r) => <b>{r.term}</b> },
            { key: "status", label: "Status", render: (r) => <Badge tone={ST[r.status]?.[1]}>{ST[r.status]?.[0] || r.status}</Badge> },
            { key: "product", label: "Produto", render: (r) => canEdit(user) ? <select className="input sm" value={r.product_id || ""} onChange={(e) => edit(r, { product_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{meta.products.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select> : r.product || "—" },
            { key: "grp", label: "Grupo", render: (r) => canEdit(user) ? <select className="input sm" value={r.group_id || ""} onChange={(e) => edit(r, { group_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{meta.groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select> : r.grp || "—" },
            { key: "intent", label: "Intenção", render: (r) => canEdit(user) ? <select className="input sm" value={r.intent} onChange={(e) => edit(r, { intent: e.target.value })}>{INTENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : r.intent },
            { key: "weight", label: "Peso estratégico", num: true, render: (r) => canEdit(user) ? <select className="input sm" value={r.weight} onChange={(e) => edit(r, { weight: Number(e.target.value) })}>{[1, 2, 3, 4, 5].map((w) => <option key={w} value={w}>{w}</option>)}</select> : r.weight },
            { key: "runs", label: "Consultas 30d", num: true, sort: (r) => r.stats?.runs || 0, render: (r) => num(r.stats?.runs) },
            { key: "incidence", label: "Incidência", num: true, sort: (r) => r.stats?.incidence || 0, render: (r) => r.stats ? pct(r.stats.incidence) : "—" },
            { key: "advertisers", label: "Anunciantes", num: true, sort: (r) => r.stats?.advertisers || 0, render: (r) => num(r.stats?.advertisers) },
            { key: "est_monthly_cost", label: "Custo est./mês", num: true, render: (r) => r.est_monthly_cost ? brl(r.est_monthly_cost) : "—", hidden: tab !== "sugestoes" },
            { key: "origin", label: "Origem", render: (r) => r.origin },
            { key: "rationale", label: "Justificativa", className: "wrap", render: (r) => <span className="faint" style={{ fontSize: 12 }}>{r.rationale || "—"}</span>, hidden: tab !== "sugestoes" },
          ]} />}
        </Card>
      </div>
      {modal === "new" && <NewKeywords onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); reloadMeta(); }} />}
      {modal === "import" && <ImportKeywords onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); reloadMeta(); }} />}
    </>
  );
}

function NewKeywords({ onClose, onSaved }: any) {
  const { meta, toast } = useApp();
  const [f, setF] = useState<any>({ term: "", product_id: "", group_id: "", intent: "institucional", weight: 3 });
  const [newGroup, setNewGroup] = useState("");
  const save = async () => {
    let group_id = f.group_id;
    if (newGroup.trim()) group_id = (await api("/keyword-groups", { body: { name: newGroup.trim() } })).id;
    const r = await api("/keywords", { body: { ...f, group_id, product_id: f.product_id || null } });
    toast(`${r.created} criada(s)${r.duplicates ? `, ${r.duplicates} duplicada(s) ignorada(s)` : ""}`); onSaved();
  };
  return (
    <Modal title="Adicionar palavras-chave" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save}>Salvar</Button></>}>
      <div className="stack lg">
        <Field label="Termos (um por linha)"><textarea className="textarea" rows={6} value={f.term} onChange={(e) => setF({ ...f, term: e.target.value })} placeholder={"Senior ERP preço\nSenior HCM demonstração"} /></Field>
        <div className="grid g2">
          <Field label="Produto"><select className="input" value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}><option value="">Institucional</option>{meta.products.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Grupo"><select className="input" value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })}><option value="">—</option>{meta.groups.map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
          <Field label="ou novo grupo"><input className="input" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} /></Field>
          <Field label="Peso estratégico (1–5)"><input className="input" type="number" min={1} max={5} value={f.weight} onChange={(e) => setF({ ...f, weight: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Intenção"><Seg value={f.intent} onChange={(v) => setF({ ...f, intent: v })} options={INTENTS as any} /></Field>
      </div>
    </Modal>
  );
}

function ImportKeywords({ onClose, onSaved }: any) {
  const { toast } = useApp();
  const [csv, setCsv] = useState("termo;produto;intencao;peso\n");
  const save = async () => { const r = await api("/keywords/import", { body: { csv } }); toast(`${r.created} de ${r.total} importada(s)`); onSaved(); };
  return (
    <Modal title="Importar palavras-chave (CSV ou Excel salvo como CSV)" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save}>Importar</Button></>}>
      <div className="stack">
        <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
        <textarea className="textarea mono" rows={10} value={csv} onChange={(e) => setCsv(e.target.value)} />
        <span className="faint" style={{ fontSize: 12 }}>Colunas aceitas: termo, produto, intencao, peso, status. Separador ; ou ,.</span>
      </div>
    </Modal>
  );
}
