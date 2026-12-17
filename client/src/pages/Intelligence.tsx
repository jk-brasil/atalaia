import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Download, Image as ImageIcon } from "lucide-react";
import { useApi, useApp, useFilters, pct, num, dt, dateOnly, download, qs, useDebounced } from "../lib";
import { Card, Badge, Table, Tabs, Loading, ErrorBox, Note, Button, BarList, SEV_TONE, SEV_LABEL, Seg, Drawer } from "../ui";
import { TimeChart, BrazilMap, HeatMatrix, SERIES } from "../charts";
import { FilterBar } from "../FilterBar";
import { AuctionInsights } from "./Auction";

export const PS_TONE: Record<string, string> = { sem_autorizacao: "serious", termo_restrito: "crit", autorizacao_expirada: "crit", fora_territorio: "warn", produto_nao_autorizado: "warn", posicionamento: "warn", autorizado: "good", proprio: "", irrelevante: "" };

export default function Intelligence() {
  const [sp] = useSearchParams();
  const { filters, patch } = useFilters();
  const [tab, setTab] = useState("explorar");
  useEffect(() => {
    const term = sp.get("term"); const ibge = sp.get("ibge");
    if (term) { /* termo vindo de drill-down */ }
    if (ibge) setTab("geografia");
    if (sp.get("tab")) setTab(sp.get("tab")!);
  }, []);
  return (
    <>
      <div className="page-head"><div><h1>Inteligência competitiva</h1><p>Explore observações com filtros combináveis, biblioteca de criativos, padrões geográficos e temporais e insights automáticos. Comparações entre períodos são normalizadas pelo volume de consultas para controlar diferenças de cobertura.</p></div></div>
      <FilterBar />
      <Tabs value={tab} onChange={setTab} tabs={[["explorar", "Explorador"], ["biblioteca", "Biblioteca de anúncios"], ["tendencias", "Tendências"], ["geografia", "Geografia"], ["insights", "Insights"], ["leilao", "Leilão (Google Ads)"]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "explorar" && <Explorer initialQ={sp.get("term") || ""} />}
        {tab === "biblioteca" && <Library />}
        {tab === "tendencias" && <Trends />}
        {tab === "geografia" && <Geography />}
        {tab === "insights" && <Insights />}
        {tab === "leilao" && <AuctionInsights />}
      </div>
    </>
  );
}

function Explorer({ initialQ }: { initialQ: string }) {
  const { query } = useFilters();
  const { meta } = useApp();
  const nav = useNavigate();
  const [q, setQ] = useState(initialQ); const dq = useDebounced(q);
  const [page, setPage] = useState(0);
  const [all, setAll] = useState(false);
  const extra = `${query ? "&" : "?"}${qs({ q: dq, limit: 100, offset: page * 100, all: all ? "1" : "" }).slice(1)}`;
  const { data, loading, error, reload } = useApi(`/analytics/explore${query}${extra}`, [query, extra]);
  useEffect(() => setPage(0), [query, dq, all]);
  return (
    <Card flush title={<div className="row"><input className="input sm" placeholder="Buscar em título, descrição, domínio, anunciante" style={{ width: 320 }} value={q} onChange={(e) => setQ(e.target.value)} />
      <Seg value={all ? "all" : "occ"} onChange={(v) => setAll(v === "all")} options={[["occ", "Somente ocorrências"], ["all", "Todos os anúncios"]]} /></div>}
      actions={<><span className="faint">{num(data?.total)} observações</span><Button size="sm" icon={<Download size={14} />} onClick={() => download(`/analytics/explore.csv${query}${query ? "&" : "?"}q=${encodeURIComponent(dq)}`)}>CSV</Button></>}>
      {error && <ErrorBox error={error} retry={reload} />}
      {loading && !data ? <Loading /> : <Table id="explore" rows={data?.rows || []} maxHeight={640} onRow={(r) => nav(`/anunciantes/${r.advertiser_id}`)} cols={[
        { key: "observed_at", label: "Observado (hora local)", render: (r) => dt(r.observed_at, r.tz) },
        { key: "term", label: "Termo" },
        { key: "municipality", label: "Município", render: (r) => `${r.municipality}/${r.uf}` },
        { key: "device", label: "Disp." },
        { key: "advertiser", label: "Anunciante", render: (r) => <>{r.advertiser}{r.is_demo ? <span className="faint"> (demo)</span> : null}</> },
        { key: "domain", label: "Domínio", hidden: true },
        { key: "position", label: "Pos.", num: true, render: (r) => `${r.position}${r.block === "top" ? " ↑" : ""}` },
        { key: "title", label: "Título do anúncio", className: "wrap" },
        { key: "flags", label: "Sinais", render: (r) => <span className="row" style={{ gap: 4 }}>{r.above_brand ? <Badge tone="serious">acima da marca</Badge> : null}{r.explicit_brand_use ? <Badge tone="warn">usa a marca</Badge> : null}</span> },
        { key: "partner_status", label: "Status", render: (r) => <Badge tone={PS_TONE[r.partner_status]} title={meta.partnerStatus[r.partner_status]?.label}>{meta.partnerStatus[r.partner_status]?.label?.split(" ").slice(0, 3).join(" ") || r.partner_status}</Badge> },
        { key: "capture_status", label: "Captura", hidden: true },
        { key: "shot_id", label: "Evidência", render: (r) => r.shot_id ? <a onClick={(e) => { e.stopPropagation(); nav(`/evidencias?id=${r.shot_id}`); }} className="btn sm ghost"><ImageIcon size={14} />abrir</a> : "—" },
      ]} />}
      {data && data.total > 100 && <div className="row between" style={{ padding: 10 }}><span className="faint">Página {page + 1} de {Math.ceil(data.total / 100)}</span><div className="row"><Button size="sm" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</Button><Button size="sm" disabled={(page + 1) * 100 >= data.total} onClick={() => setPage(page + 1)}>Próxima</Button></div></div>}
    </Card>
  );
}

function Library() {
  const { query } = useFilters();
  const nav = useNavigate();
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const { data, loading } = useApi<any[]>(`/analytics/library${query}${query ? "&" : "?"}q=${encodeURIComponent(dq)}`, [query, dq]);
  const [open, setOpen] = useState<any>(null);
  return (
    <div className="stack lg">
      <div className="row"><input className="input" placeholder="Buscar no texto dos criativos" style={{ width: 360 }} value={q} onChange={(e) => setQ(e.target.value)} /><span className="faint">{data?.length ?? 0} criativos únicos (agrupados por texto normalizado)</span></div>
      {loading && !data ? <Loading /> : <div className="grid g3">{(data || []).map((a) => (
        <div key={a.ad_hash} className="card" style={{ padding: 14, cursor: "pointer" }} onClick={() => setOpen(a)}>
          <div className="faint" style={{ fontSize: 12 }}>Patrocinado · {a.display_url || a.domain}</div>
          <div style={{ color: "var(--s1)", fontSize: 15, fontWeight: 550, margin: "2px 0" }}>{a.title}</div>
          <div style={{ fontSize: 13 }} className="muted">{a.description}</div>
          <div className="row" style={{ marginTop: 10, gap: 4 }}>{(a.semantic?.flags || []).slice(0, 4).map((f: any) => <Badge key={f.key} tone={f.key === "uso_marca" || f.key === "site_oficial" ? "warn" : ""}>{f.label}</Badge>)}</div>
          <div className="row between faint" style={{ fontSize: 12, marginTop: 10 }}><span>{a.advertiser}</span><span>{a.appearances}× · {a.ufs} UFs · {dateOnly(a.first_seen)}–{dateOnly(a.last_seen)}</span></div>
        </div>))}</div>}
      {open && <Drawer title="Criativo" onClose={() => setOpen(null)}>
        <div className="stack lg">
          <div className="card" style={{ padding: 14 }}><div className="faint" style={{ fontSize: 12 }}>{open.display_url}</div><div style={{ color: "var(--s1)", fontSize: 16, fontWeight: 550 }}>{open.title}</div><div>{open.description}</div></div>
          <dl className="kv"><dt>Anunciante</dt><dd><a onClick={() => nav(`/anunciantes/${open.advertiser_id}`)} style={{ cursor: "pointer" }}>{open.advertiser}</a></dd><dt>Domínio</dt><dd>{open.domain}</dd><dt>Aparições</dt><dd>{open.appearances}</dd><dt>Primeira / última</dt><dd>{dt(open.first_seen)} / {dt(open.last_seen)}</dd><dt>Termos</dt><dd>{open.terms}</dd><dt>Hash do criativo</dt><dd className="mono" style={{ fontSize: 11 }}>{open.ad_hash}</dd></dl>
          <Card title="Análise semântica" sub={open.semantic?.engine}>
            <div className="stack">{(open.semantic?.flags || []).map((f: any) => <div key={f.key} className="row"><Badge>{f.label}</Badge><span className="faint">“{f.match}”</span></div>)}
              <div>Potencial de confusão: <b>{pct(open.semantic?.confusion || 0, 0)}</b></div>
              <Note>{open.semantic?.disclaimer || "Classificação indicativa; enquadramento jurídico é humano."}</Note></div>
          </Card>
        </div>
      </Drawer>}
    </div>
  );
}

function Trends() {
  const { query } = useFilters();
  const { meta } = useApp();
  const { data, loading } = useApi(`/analytics/summary${query}`, [query]);
  if (loading && !data) return <Loading rows={8} />;
  if (!data) return null;
  return (
    <div className="stack lg">
      <div className="grid g2">
        <Card title="Incidência diária"><TimeChart data={data.series} keys={[{ key: "incidence", name: "Incidência" }]} fmt={(v) => pct(v, 0)} /></Card>
        <Card title="Presença da marca nos anúncios"><TimeChart data={data.series} keys={[{ key: "brandPresence", name: "Presença da marca", color: SERIES[2] }]} fmt={(v) => pct(v, 0)} /></Card>
        <Card title="Anunciantes distintos por dia"><TimeChart data={data.series} keys={[{ key: "advertisers", name: "Anunciantes", color: SERIES[1] }]} /></Card>
        <Card title="Consultas executadas por dia" sub="volume amostral (denominador)"><TimeChart data={data.series} keys={[{ key: "runs", name: "Consultas", color: SERIES[6] }]} area /></Card>
      </div>
      <Card title="Dia da semana × hora local"><HeatMatrix data={data.matrix} /></Card>
      <div className="grid g3">
        <Card title="Por categoria de anunciante"><BarList items={data.categories} value={(r) => r.occurrences} label={(r) => meta.categories[r.k] || r.k} format={(v, r) => `${num(v)} · ${r.advertisers} anunc.`} /></Card>
        <Card title="Por status de canal"><BarList items={data.partnerStatus} value={(r) => r.occurrences} label={(r) => meta.partnerStatus[r.k]?.label || r.k} format={(v) => num(v)} /></Card>
        <Card title="Termos por pressão"><BarList items={data.keywords.slice(0, 12)} value={(r) => r.pressure} label={(r) => r.term} format={(v) => num(v, 2)} /></Card>
      </div>
    </div>
  );
}

function Geography() {
  const { query, filters, patch } = useFilters();
  const [level, setLevel] = useState<"uf" | "municipio">("uf");
  const { data, loading } = useApi<any[]>(`/analytics/geo${query}${query ? "&" : "?"}level=${level}`, [query, level]);
  const { data: uf } = useApi<any[]>(`/analytics/geo${query}`, [query]);
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title="Incidência por estado" sub="clique para filtrar">{uf ? <BrazilMap data={uf} height={460} selected={filters.ufs} onSelect={(u) => patch({ ufs: filters.ufs?.includes(u) ? filters.ufs.filter((x) => x !== u) : [...(filters.ufs || []), u] })} /> : <Loading />}</Card>
      <Card flush title="Ranking geográfico" actions={<Seg value={level} onChange={setLevel} options={[["uf", "Estados"], ["municipio", "Municípios"]]} />}>
        {loading && !data ? <Loading /> : <Table id={`geo-${level}`} rows={(data || []).map((r) => ({ ...r, id: r.key }))} maxHeight={560} initialSort={["incidence", "desc"]} cols={[
          { key: "key", label: level === "uf" ? "UF" : "IBGE", render: (r) => level === "uf" ? r.key : <span className="mono">{r.key}</span> },
          { key: "name", label: "Nome", render: (r) => `${r.name || ""}${r.uf && level === "municipio" ? "/" + r.uf : ""}` },
          { key: "runs", label: "Consultas", num: true, render: (r) => num(r.runs) },
          { key: "occurrences", label: "Ocorrências", num: true, render: (r) => num(r.occurrences) },
          { key: "advertisers", label: "Anunciantes", num: true },
          { key: "incidence", label: "Incidência", num: true, render: (r) => <span title={r.runs < 10 ? "Amostra pequena (<10 consultas)" : undefined}>{pct(r.incidence)}{r.runs < 10 ? " *" : ""}</span> },
          { key: "pressure", label: "Pressão", num: true, render: (r) => num(r.pressure, 2) },
        ]} />}
        <p className="faint" style={{ fontSize: 11.5, padding: "0 12px" }}>* amostra com menos de 10 consultas — interpretar com cautela.</p>
      </Card>
    </div>
  );
}

function Insights() {
  const { query } = useFilters();
  const nav = useNavigate();
  const [days, setDays] = useState(7);
  const { data, loading } = useApi(`/analytics/insights${query}${query ? "&" : "?"}days=${days}`, [query, days]);
  return (
    <Card title="Insights automáticos" sub={data ? `${data.period} vs. ${data.basePeriod}` : ""} actions={<Seg value={days} onChange={setDays} options={[[7, "7 dias"], [14, "14 dias"], [30, "30 dias"]]} />}>
      {loading && !data ? <Loading /> : data && <div className="stack lg">
        <Note>{data.note} Base: {num(data.runsCurrent)} consultas no período atual e {num(data.runsPrevious)} no anterior.</Note>
        {data.items.map((i: any, n: number) => (
          <div key={n} className="row nowrap" style={{ alignItems: "flex-start", borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
            <Badge tone={SEV_TONE[i.severity]}>{SEV_LABEL[i.severity]}</Badge>
            <div className="stack" style={{ gap: 4 }}><span>{i.text}</span><span className="faint" style={{ fontSize: 12 }}>Tipo: {i.type} · dados: {JSON.stringify(i.data)}</span></div>
            <Button size="sm" style={{ marginLeft: "auto" }} onClick={() => nav(`/anunciantes/${i.advertiserId}`)}>Ver anunciante</Button>
          </div>))}
        {!data.items.length && <span className="faint">Nenhuma variação relevante.</span>}
      </div>}
    </Card>
  );
}
