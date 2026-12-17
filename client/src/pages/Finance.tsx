import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload, Info } from "lucide-react";
import { api, useApi, useApp, useFilters, brl, pct, num, dt, canEdit } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Modal, Field, Stat, Tabs, BarList, Seg, ErrorBox } from "../ui";
import { PressureScatter, TimeChart, SERIES } from "../charts";
import { FilterBar } from "../FilterBar";

const SC_LABEL: Record<string, string> = { conservador: "Conservador", provavel: "Provável", otimista: "Otimista" };
const DIM_LABEL: Record<string, string> = { advertiser: "Anunciante", term: "Palavra-chave", uf: "Estado", region: "Região", device: "Dispositivo", local_hour: "Hora local", product: "Produto" };

export default function Finance() {
  const { query } = useFilters();
  const { user } = useApp();
  const nav = useNavigate();
  const { data: d, loading, error, reload } = useApi(`/finance${query}`, [query]);
  const [dim, setDim] = useState("advertiser");
  const [imp, setImp] = useState(false);
  const [tab, setTab] = useState("visao");
  const m = d?.model;
  const prob = m?.scenarios.find((s: any) => s.scenario === "provavel");
  return (
    <>
      <div className="page-head">
        <div><h1>Inteligência financeira</h1><p>Estimativa defensável do impacto da concorrência nos termos de marca. Os valores separam <b>dados observados</b>, <b>dados oficiais</b>, <b>cálculos</b> e <b>premissas</b>, com cenários, intervalo de incerteza e limitações. Correlação não é tratada como causalidade.</p></div>
        {canEdit(user) && <Button icon={<Upload size={16} />} onClick={() => setImp(true)}>Importar métricas (CSV/Excel)</Button>}
      </div>
      <FilterBar />
      {error && <ErrorBox error={error} retry={reload} />}
      {loading && !d ? <Loading rows={10} /> : d && <div className="stack lg">
        <div className="row">
          <Badge tone={m.method === "observado" ? "good" : "warn"}>Método: {m.method === "observado" ? "diferença observada (tercis de pressão + bootstrap)" : "premissas configuradas"}</Badge>
          <Badge tone={m.confidence === "alta" ? "good" : m.confidence === "média" ? "warn" : "serious"}>Confiança {m.confidence}</Badge>
          {d.media.map((s: any) => <Badge key={s.source} tone={s.source === "demo" ? "warn" : "info"}>{s.source === "demo" ? "métricas sintéticas (demo)" : s.source}: {s.rows} linhas, {s.first} a {s.last}</Badge>)}
          {!d.media.length && <Badge tone="serious">sem métricas oficiais importadas</Badge>}
        </div>
        <Tabs value={tab} onChange={setTab} tabs={[["visao", "Cenários"], ["segmentos", "Segmentação"], ["intervencoes", "Economia e ROI"], ["metodologia", "Metodologia e premissas"]]} />
        {tab === "visao" && <>
          <div className="grid g3">{m.scenarios.map((s: any) => (
            <Card key={s.scenario} title={SC_LABEL[s.scenario]} sub={m.method === "observado" ? (s.scenario === "conservador" ? "P10" : s.scenario === "provavel" ? "P50" : "P90") : `fator ${m.assumptions.scenarioFactors[s.scenario]}`} className={s.scenario === "provavel" ? "" : ""}>
              <dl className="kv" style={{ gridTemplateColumns: "1fr auto" }}>
                <dt>Sobrecusto por clique (ΔCPC)</dt><dd className="num">{brl(s.overCpc)}</dd>
                <dt><b>Investimento adicional</b></dt><dd className="num"><b>{brl(s.extraSpend)}</b></dd>
                <dt>Cliques potencialmente perdidos</dt><dd className="num">{num(s.lostClicks)}</dd>
                <dt>Leads</dt><dd className="num">{num(s.leads, 1)}</dd><dt>MQLs</dt><dd className="num">{num(s.mqls, 1)}</dd><dt>SQLs</dt><dd className="num">{num(s.sqls, 1)}</dd>
                <dt>Oportunidades</dt><dd className="num">{num(s.opportunities, 1)}</dd><dt>Negócios</dt><dd className="num">{num(s.won, 2)}</dd>
                <dt><b>Receita em risco</b></dt><dd className="num"><b>{brl(s.revenueAtRisk)}</b></dd><dt>ARR em risco</dt><dd className="num">{brl(s.arrAtRisk)}</dd>
              </dl>
            </Card>))}</div>
          <div className="grid g2">
            <Card title="Dados oficiais (Google Ads)" sub="período filtrado">
              {m.official.hasData ? <div className="grid g3">
                <Stat label="Investimento" kind="oficial" value={brl(m.official.cost)} /><Stat label="Cliques" kind="oficial" value={num(m.official.clicks)} /><Stat label="CPC médio" kind="oficial" value={brl(m.official.cpc)} />
                <Stat label="CTR" kind="oficial" value={pct(m.official.ctr, 2)} /><Stat label="Parcela de impressões" kind="oficial" value={pct(m.official.impressionShare)} /><Stat label="Parcela no topo" kind="oficial" value={pct(m.official.topImpressionShare)} />
              </div> : <Note tone="warn">Sem métricas oficiais no período. Importe um CSV do Google Ads (ou conecte a API em Configurações → Integrações) para valorar o impacto.</Note>}
            </Card>
            <Card title="Dados observados (amostra)">
              <div className="grid g3">
                <Stat label="Consultas" kind="amostral" value={num(m.observed.runs)} /><Stat label="Pressão média" kind="amostral" value={num(m.observed.avgPressure, 3)} foot="anúncios não autorizados/consulta" /><Stat label="Taxa acima da marca" kind="amostral" value={pct(m.observed.avgAboveRate)} />
              </div>
              {m.calculated && <p style={{ fontSize: 12.5, marginBottom: 0 }}>Cálculo: CPC mediano {brl(m.calculated.cpcLow)} em {m.calculated.lowPressureDays} dias de baixa pressão vs. {brl(m.calculated.cpcHigh)} em {m.calculated.highPressureDays} dias de alta pressão; CTR {pct(m.calculated.ctrLow, 2)} → {pct(m.calculated.ctrHigh, 2)}. Dias com ambos os dados: {m.observed.daysWithBoth}.</p>}
            </Card>
          </div>
          <div className="grid g2">
            <Card title="CPC diário × pressão competitiva" sub="cada ponto é um dia"><PressureScatter data={m.series} /></Card>
            <Card title="CPC oficial diário"><TimeChart data={m.series} keys={[{ key: "cpc", name: "CPC" }]} fmt={(v) => `R$ ${v.toFixed(2)}`} /></Card>
          </div>
        </>}
        {tab === "segmentos" && <Card title={`Distribuição do impacto por ${DIM_LABEL[dim].toLowerCase()}`} sub="cenário provável · a soma é igual ao total (sem dupla contagem)" actions={<Seg value={dim} onChange={setDim} options={Object.entries(DIM_LABEL) as any} />} flush>
          <div className="grid g2" style={{ padding: 14 }}>
            <BarList items={d.allocations[dim].slice(0, 15)} value={(r) => r.share} label={(r) => dim === "local_hour" ? `${r.label}h` : String(r.label ?? "—")} format={(v) => pct(v)} onClick={dim === "advertiser" ? (r) => nav(`/anunciantes/${r.key}`) : undefined} />
            <Table rows={d.allocations[dim].map((r: any) => ({ ...r, id: r.key }))} maxHeight={480} cols={[
              { key: "label", label: DIM_LABEL[dim], render: (r: any) => dim === "local_hour" ? `${r.label}h` : r.label ?? "—" },
              { key: "occurrences", label: "Ocorr.", num: true }, { key: "share", label: "Part.", num: true, render: (r: any) => pct(r.share) },
              { key: "extraSpend", label: "Sobrecusto", num: true, render: (r: any) => brl(r.extraSpend) }, { key: "revenueAtRisk", label: "Receita em risco", num: true, render: (r: any) => brl(r.revenueAtRisk) },
            ]} />
          </div>
        </Card>}
        {tab === "intervencoes" && <div className="stack lg">
          <div className="grid g3">
            <Stat label="Economia estimada" kind="estimado" value={brl(d.interventions.savings)} foot="somente casos com amostra suficiente (≥20 consultas antes e depois)" />
            <Stat label="Custo da plataforma no período" kind="operacional" value={brl(d.interventions.platformCost)} foot="premissa configurável" />
            <Stat label="ROI" kind="estimado" value={d.interventions.roi !== null ? `${num(d.interventions.roi, 2)}×` : "—"} foot="economia ÷ custo" />
          </div>
          <Note icon={<Info size={16} />}>Comparação antes/depois do primeiro envio (30 dias em cada lado), valorada pela participação do anunciante no impacto. Reduções podem ter outras causas (orçamento, sazonalidade); não há atribuição causal comprovada.</Note>
          <Card flush><Table rows={d.interventions.items.map((r: any) => ({ ...r, id: r.caseId }))} onRow={(r: any) => nav(`/anunciantes/${r.advertiserId}`)} empty="Nenhuma comunicação enviada." cols={[
            { key: "advertiser", label: "Anunciante" }, { key: "firstSent", label: "1º envio", render: (r: any) => dt(r.firstSent) }, { key: "status", label: "Status do caso" },
            { key: "b", label: "Incidência antes", num: true, render: (r: any) => `${pct(r.before.incidence)} (${r.before.runs})` }, { key: "a", label: "Depois", num: true, render: (r: any) => `${pct(r.after.incidence)} (${r.after.runs})` },
            { key: "reduction", label: "Redução", num: true, render: (r: any) => pct(r.reduction) }, { key: "estimatedSavings", label: "Economia", num: true, render: (r: any) => r.sufficient ? brl(r.estimatedSavings) : <span className="faint">amostra insuficiente</span> },
          ]} /></Card>
        </div>}
        {tab === "metodologia" && <div className="grid g2" style={{ alignItems: "start" }}>
          <Card title="Fórmulas"><ol style={{ margin: 0, paddingLeft: 18 }} className="stack">{m.formulas.map((f: string) => <li key={f} style={{ fontSize: 13 }}>{f}</li>)}</ol></Card>
          <Card title="Limitações e incertezas"><ul style={{ margin: 0, paddingLeft: 18 }} className="stack">{m.limitations.map((f: string) => <li key={f} style={{ fontSize: 13 }}>{f}</li>)}</ul></Card>
          <Card title="Premissas em uso" sub="editáveis em Configurações → Premissas financeiras" className="span2">
            <dl className="kv" style={{ gridTemplateColumns: "repeat(4, auto 1fr)" }}>
              <dt>Taxa de lead</dt><dd>{pct(m.assumptions.leadRate, 2)}</dd><dt>Lead → MQL</dt><dd>{pct(m.assumptions.mqlRate)}</dd><dt>MQL → SQL</dt><dd>{pct(m.assumptions.sqlRate)}</dd><dt>SQL → oportunidade</dt><dd>{pct(m.assumptions.oppRate)}</dd>
              <dt>Fechamento</dt><dd>{pct(m.assumptions.winRate)}</dd><dt>Ticket médio</dt><dd>{brl(m.assumptions.avgTicket)}</dd><dt>ARR médio</dt><dd>{brl(m.assumptions.avgArr)}</dd><dt>CPC padrão</dt><dd>{brl(m.assumptions.defaultCpc)}</dd>
              <dt>Elasticidade CPC</dt><dd>{pct(m.assumptions.fallbackCpcUpliftPerCompetitor)}/concorrente</dd><dt>Perda de CTR</dt><dd>{pct(m.assumptions.fallbackCtrLossPerCompetitorAbove)}/concorrente acima</dd><dt>Dias mín./grupo</dt><dd>{m.assumptions.minDaysPerGroup}</dd><dt>Custo plataforma/mês</dt><dd>{brl(m.assumptions.platformMonthlyCost)}</dd>
            </dl>
            <Note>Alterações de orçamento ou campanhas no Google Ads nunca são executadas pela plataforma: recomendações dependem de autorização humana específica.</Note>
          </Card>
        </div>}
      </div>}
      {imp && <ImportMedia onClose={() => setImp(false)} onSaved={() => { setImp(false); reload(); }} />}
    </>
  );
}

function ImportMedia({ onClose, onSaved }: any) {
  const { toast } = useApp();
  const [source, setSource] = useState("google_ads");
  const [csv, setCsv] = useState("data;palavra_chave;uf;dispositivo;impressoes;cliques;custo;conversoes;parcela_de_impressoes;parcela_superior\n");
  const save = async () => { try { const r = await api("/finance/import", { body: { csv, source } }); toast(`${r.imported} linha(s) importada(s), ${r.ignored} ignorada(s)`); onSaved(); } catch (e: any) { toast(e.message, true); } };
  return (
    <Modal wide title="Importar métricas oficiais" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save}>Importar</Button></>}>
      <div className="stack">
        <Field label="Fonte"><Seg value={source} onChange={setSource} options={[["google_ads", "Google Ads"], ["auction_insights", "Auction Insights"], ["ga4", "GA4"], ["hubspot", "HubSpot/CRM"], ["csv", "Outra planilha"]]} /></Field>
        <input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
        <textarea className="textarea mono" rows={10} value={csv} onChange={(e) => setCsv(e.target.value)} />
        <span className="faint" style={{ fontSize: 12 }}>Colunas reconhecidas (pt ou en): data/date, palavra_chave/keyword, uf, dispositivo/device, impressoes, cliques, custo/investimento, conversoes, parcela_de_impressoes, parcela_superior, leads, mqls, sqls, oportunidades, receita. Datas em AAAA-MM-DD ou DD/MM/AAAA. Reimportar o mesmo dia substitui os valores.</span>
      </div>
    </Modal>
  );
}
