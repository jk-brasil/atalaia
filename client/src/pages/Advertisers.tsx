import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { GitBranch, Check, X, RefreshCw } from "lucide-react";
import { api, useApi, useApp, useFilters, brl, pct, num, dt, canEdit } from "../lib";
import { Card, Badge, Table, Loading, ErrorBox, ScoreBadge, Tabs, MultiSelect, Button, Note } from "../ui";
import { FilterBar } from "../FilterBar";

export default function Advertisers() {
  const { query } = useFilters();
  const { meta, user, toast } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState("lista");
  const [cats, setCats] = useState<string[]>([]);
  const [levels, setLevels] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const { data, error, loading, reload } = useApi<any[]>(`/advertisers${query}`, [query]);
  const rows = useMemo(() => (data || []).filter((a) => (!cats.length || cats.includes(a.category)) && (!levels.length || levels.includes(a.score_level)) && (!q || `${a.name} ${a.primary_domain} ${a.cnpj || ""}`.toLowerCase().includes(q.toLowerCase()))), [data, cats, levels, q]);
  return (
    <>
      <div className="page-head">
        <div><h1>Anunciantes</h1><p>Cadastro enriquecido dos anunciantes observados, com Brand Impact Score, categoria, impacto estimado e histórico. Dados enriquecidos exibem fonte, data e confiança, e podem ser corrigidos manualmente.</p></div>
        {canEdit(user) && <Button icon={<RefreshCw size={16} />} onClick={async () => { const r = await api("/scores/recompute", { body: {} }); toast(`Scores recalculados (${r.computed})`); reload(); }}>Recalcular scores</Button>}
      </div>
      <FilterBar compact />
      <Tabs value={tab} onChange={setTab} tabs={[["lista", "Anunciantes"], ["relacionamentos", "Mapa de relacionamentos"]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "lista" && <Card flush title={<div className="row"><input className="input sm" placeholder="Nome, domínio ou CNPJ" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
          <MultiSelect label="Categoria" options={Object.entries(meta.categories).map(([k, v]) => ({ value: k, label: v as string }))} value={cats} onChange={setCats} />
          <MultiSelect label="Nível" options={["Crítico", "Alto", "Moderado", "Baixo", "Residual"].map((l) => ({ value: l, label: l }))} value={levels} onChange={setLevels} /></div>}>
          {error && <ErrorBox error={error} retry={reload} />}
          {loading && !data ? <Loading /> : <Table id="advertisers" rows={rows} onRow={(r) => nav(`/anunciantes/${r.id}`)} maxHeight={680} cols={[
            { key: "name", label: "Anunciante", render: (r) => <div><b>{r.name}</b>{r.is_demo ? <span className="faint"> (fictício)</span> : null}<div className="faint" style={{ fontSize: 12 }}>{r.primary_domain}</div></div> },
            { key: "score", label: "Brand Impact Score", render: (r) => <ScoreBadge score={r.score} level={r.score_level} />, sort: (r) => r.score ?? -1 },
            { key: "category", label: "Categoria", render: (r) => meta.categories[r.category] || r.category },
            { key: "incidence", label: "Incidência", num: true, sort: (r) => r.stats?.incidence || 0, render: (r) => r.stats ? pct(r.stats.incidence) : "—" },
            { key: "occurrences", label: "Ocorrências", num: true, sort: (r) => r.stats?.occurrences || 0, render: (r) => num(r.stats?.occurrences || 0) },
            { key: "ufs", label: "UFs", num: true, sort: (r) => r.stats?.ufs || 0, render: (r) => r.stats?.ufs || 0 },
            { key: "above", label: "Acima da marca", num: true, sort: (r) => r.stats?.above || 0, render: (r) => num(r.stats?.above || 0) },
            { key: "impact", label: "Sobrecusto est.", num: true, sort: (r) => r.impact?.extraSpend || 0, render: (r) => r.impact ? brl(r.impact.extraSpend) : "—" },
            { key: "share", label: "Part. no impacto", num: true, sort: (r) => r.impact?.share || 0, render: (r) => r.impact ? pct(r.impact.share) : "—", hidden: true },
            { key: "cases", label: "Casos", num: true },
            { key: "cnpj", label: "CNPJ", hidden: true },
            { key: "last_seen", label: "Última aparição", render: (r) => dt(r.stats?.last_seen || r.last_seen), sort: (r) => r.stats?.last_seen || r.last_seen },
          ]} />}
        </Card>}
        {tab === "relacionamentos" && <Relationships />}
      </div>
    </>
  );
}

const REL_STATUS: Record<string, [string, string]> = { pendente: ["Pendente de revisão", "warn"], confirmado: ["Confirmado", "good"], rejeitado: ["Rejeitado", ""] };
function Relationships() {
  const { user, toast } = useApp();
  const { data, reload, loading } = useApi<any[]>("/relationships");
  const confirmed = (data || []).filter((r) => r.status !== "rejeitado");
  // grafo simples: nós em círculo
  const nodes = [...new Set(confirmed.flatMap((r) => [r.from_id, r.to_id]))];
  const R = 170, C = 220;
  const pos = new Map(nodes.map((n, i) => [n, { x: C + R * Math.cos((2 * Math.PI * i) / Math.max(1, nodes.length)), y: C + R * Math.sin((2 * Math.PI * i) / Math.max(1, nodes.length)) }]));
  const setStatus = async (r: any, status: string) => { await api(`/relationships/${r.id}`, { method: "PUT", body: { status } }); toast("Revisão registrada"); reload(); };
  if (loading && !data) return <Loading />;
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title={<span className="row"><GitBranch size={16} />Grafo de relacionamentos</span>} sub="linhas tracejadas = pendentes de revisão humana">
        {nodes.length ? <svg viewBox="0 0 440 440" style={{ width: "100%", maxHeight: 460 }} role="img" aria-label="Grafo de relacionamentos">
          {confirmed.map((r) => { const a = pos.get(r.from_id)!, b = pos.get(r.to_id)!; return <line key={r.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={r.status === "confirmado" ? "var(--s1)" : "var(--text-3)"} strokeWidth={2} strokeDasharray={r.status === "pendente" ? "5 4" : undefined}><title>{`${r.from_id} → ${r.to_id}: ${r.kind} (${Math.round(r.confidence * 100)}%)`}</title></line>; })}
          {nodes.map((n) => { const p = pos.get(n)!; return <g key={n}><circle cx={p.x} cy={p.y} r={8} fill="var(--surface)" stroke="var(--s1)" strokeWidth={2} /><text x={p.x} y={p.y - 13} textAnchor="middle" fontSize={10.5} fill="var(--text-2)">{n.length > 26 ? n.slice(0, 24) + "…" : n}</text></g>; })}
        </svg> : <Note>Nenhum relacionamento identificado.</Note>}
      </Card>
      <Card flush title="Relacionamentos identificados" sub="métodos passivos: domínios, CNPJ, rodapés de agência, redirecionamentos">
        <Table rows={data || []} cols={[
          { key: "from_id", label: "De" }, { key: "kind", label: "Relação" }, { key: "to_id", label: "Para" },
          { key: "confidence", label: "Confiança", num: true, render: (r) => pct(r.confidence, 0) },
          { key: "source", label: "Fonte", className: "wrap", render: (r) => <span className="faint" style={{ fontSize: 12 }}>{r.source}</span> },
          { key: "status", label: "Status", render: (r) => <Badge tone={REL_STATUS[r.status]?.[1]}>{REL_STATUS[r.status]?.[0] || r.status}</Badge> },
          { key: "act", label: "", render: (r) => canEdit(user) && r.status === "pendente" ? <span className="row nowrap"><Button size="sm" icon={<Check size={14} />} onClick={() => setStatus(r, "confirmado")} aria-label="Confirmar" /><Button size="sm" icon={<X size={14} />} onClick={() => setStatus(r, "rejeitado")} aria-label="Rejeitar" /></span> : null },
        ]} />
      </Card>
    </div>
  );
}
