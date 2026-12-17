import { useNavigate } from "react-router-dom";
import { Sparkles, ArrowRight, AlertTriangle } from "lucide-react";
import { useApi, useApp, useFilters, brl, pct, num, dt, ago } from "../lib";
import { Card, Stat, BarList, ScoreBadge, Badge, SEV_TONE, SEV_LABEL, ErrorBox, Loading, Note, Table, Tip } from "../ui";
import { TimeChart, BrazilMap, HeatMatrix, LevelBar, PressureScatter } from "../charts";
import { FilterBar } from "../FilterBar";

const CONF_TONE: Record<string, string> = { alta: "good", "média": "warn", baixa: "serious" };

export default function Dashboard() {
  const { query, filters, patch } = useFilters();
  const { meta } = useApp();
  const nav = useNavigate();
  const { data: d, error, loading, reload } = useApi(`/dashboard${query}`, [query]);
  const defs = meta.kpiDefs;
  const prob = d?.finance.scenarios.find((s: any) => s.scenario === "provavel");
  const k = d?.kpis;
  return (
    <>
      <div className="page-head">
        <div><h1>Painel executivo</h1><p>Visão consolidada de pressão competitiva sobre os termos de marca, impacto estimado e ações pendentes. Indicadores amostrais referem-se às consultas geolocalizadas executadas; indicadores oficiais vêm das integrações.</p></div>
      </div>
      <FilterBar />
      {error && <ErrorBox error={error} retry={reload} />}
      {loading && !d ? <Loading rows={10} /> : d && (
        <div className="stack lg">
          <div className="grid g6">
            <Stat label="Taxa de incidência" kind="amostral" def={defs.incidenceRate} value={pct(k.incidenceRate)} foot={<>{num(k.runs)} consultas · {num(k.occurrences)} ocorrências</>} onClick={() => nav("/inteligencia")} />
            <Stat label="Anunciantes ativos" kind="amostral" value={num(k.activeAdvertisers)} foot={<>{k.criticalAdvertisers} críticos · {k.totalAdvertisers} cadastrados</>} onClick={() => nav("/anunciantes")} />
            <Stat label="Acima da marca" kind="amostral" def={defs.topPositionRate} value={pct(k.topPositionRate)} foot={<>Presença da marca: {pct(k.brandPresence)}</>} />
            <Stat label="Sobrecusto estimado" kind="estimado" def={defs.extraSpend} value={d.finance.official.hasData ? brl(prob?.extraSpend) : "—"} foot={<><Badge tone={CONF_TONE[d.finance.confidence]}>confiança {d.finance.confidence}</Badge>{d.finance.method === "premissa" ? "por premissas" : "observado"}</>} onClick={() => nav("/financeiro")} />
            <Stat label="Receita em risco" kind="estimado" def={defs.revenueAtRisk} value={d.finance.official.hasData ? brl(prob?.revenueAtRisk, true) : "—"} foot={<>Cenário provável · ARR {brl(prob?.arrAtRisk, true)}</>} onClick={() => nav("/financeiro")} />
            <Stat label="Aprovações pendentes" kind="operacional" value={num(k.pendingCommunications)} foot={<>{k.recurrences} reincidências · {k.activeAgreements} acordos ativos</>} onClick={() => nav("/aprovacoes")} />
          </div>
          <div className="grid g6">
            <Stat label="Pressão competitiva" kind="amostral" def={defs.pressure} value={num(k.pressure, 2)} foot="anúncios não autorizados por consulta" />
            <Stat label="Share of Voice" kind="amostral" def={defs.shareOfVoice} value={pct(k.shareOfVoice)} foot="anúncios próprios / total observado" />
            <Stat label="Uso explícito da marca" kind="amostral" value={pct(k.explicitBrandRate)} foot="das ocorrências citam a marca no texto" />
            <Stat label="Cobertura efetiva" kind="operacional" def={defs.coverage} value={pct(d.coverage.effectiveCoverage)} foot={<>{num(d.coverage.municipalitiesSampled)} de {num(d.coverage.universe)} municípios do escopo · {num(d.coverage.totalMunicipalities)} no Brasil</>} onClick={() => nav("/monitoramento")} />
            <Stat label="Economia com intervenções" kind="estimado" value={brl(d.interventions.savings)} foot={<>ROI {d.interventions.roi ?? "—"}× sobre {brl(d.interventions.platformCost)} de plataforma</>} onClick={() => nav("/financeiro")} />
            <Stat label="Taxa de resolução" kind="operacional" value={pct(k.resolutionRate)} foot={<>Tempo médio: {k.avgResolutionDays ?? "—"} dias</>} onClick={() => nav("/casos")} />
          </div>
          {d.coverage.successRate !== null && d.coverage.successRate < 0.95 && <Note tone="warn" icon={<AlertTriangle size={16} />}>Taxa de sucesso das consultas no período: {pct(d.coverage.successRate)} ({d.coverage.failed} falhas, {d.coverage.incompleteCaptures} capturas incompletas). Indicadores podem estar sub-representados.</Note>}

          <div className="grid g3">
            <Card title="Evolução da incidência" sub="% das consultas com anúncio não autorizado" className="span2">
              <TimeChart data={d.series} keys={[{ key: "incidence", name: "Incidência" }]} fmt={(v) => pct(v, 0)} area height={330} />
            </Card>
            <Card title="Distribuição de criticidade" sub="Brand Impact Score">
              <LevelBar data={d.criticality} />
              <div style={{ marginTop: 18 }} className="stack">
                <div className="row between"><b style={{ fontSize: 13 }}>Insights recentes</b><a className="faint" onClick={() => nav("/inteligencia")} style={{ cursor: "pointer", fontSize: 12 }}>ver todos</a></div>
                {d.insights.length ? d.insights.map((i: any, n: number) => <div key={n} className="row nowrap" style={{ alignItems: "flex-start", fontSize: 12.5 }}><Badge tone={SEV_TONE[i.severity]}>{SEV_LABEL[i.severity]}</Badge><span style={{ cursor: "pointer" }} onClick={() => nav(`/anunciantes/${i.advertiserId}`)}>{i.text}</span></div>) : <span className="faint">Sem variações relevantes na janela de 7 dias.</span>}
              </div>
            </Card>
          </div>

          <div className="grid g3">
            <Card title="Mapa de incidência por estado" sub="clique para filtrar" className="span2">
              <div className="grid g2" style={{ alignItems: "start" }}>
                <BrazilMap data={d.geo} selected={filters.ufs} onSelect={(uf) => patch({ ufs: filters.ufs?.includes(uf) ? filters.ufs.filter((u) => u !== uf) : [...(filters.ufs || []), uf] })} />
                <div>
                  <div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>Estados mais vulneráveis (incidência)</div>
                  <BarList items={[...d.geo].sort((a: any, b: any) => b.incidence - a.incidence).slice(0, 10)} value={(r) => r.incidence} label={(r) => `${r.key} — ${r.name || ""}`} format={(v, r) => <span title={`${r.runs} consultas`}>{pct(v)}</span>} onClick={(r) => patch({ ufs: [r.key] })} />
                  <p className="faint" style={{ fontSize: 11.5 }}>Estados sem amostra aparecem em cinza; ausência de consulta não significa ausência de anúncios.</p>
                </div>
              </div>
            </Card>
            <Card title="Ranking de anunciantes" sub="por consultas com aparição" actions={<a className="btn sm ghost" onClick={() => nav("/anunciantes")}>Todos<ArrowRight size={14} /></a>}>
              <BarList items={d.advertisers} value={(r) => r.incidence} label={(r) => <span>{r.name} {r.is_demo ? <span className="faint">(demo)</span> : null}</span>} format={(v) => pct(v)} onClick={(r) => nav(`/anunciantes/${r.id}`)} />
            </Card>
          </div>

          <div className="grid g3">
            <Card title="Pressão por dia da semana e hora" className="span2"><HeatMatrix data={d.matrix} /></Card>
            <Card title="Termos mais disputados"><BarList items={d.keywords} value={(r) => r.incidence} label={(r) => r.term} format={(v) => pct(v)} onClick={(r) => nav(`/inteligencia?term=${encodeURIComponent(r.term)}`)} /></Card>
          </div>

          <div className="grid g3">
            <Card title="Produtos" sub="incidência por linha">
              <BarList items={[...d.products].sort((a: any, b: any) => b.incidence - a.incidence)} value={(r) => r.incidence} label={(r) => r.k} format={(v) => pct(v)} />
              <div className="faint" style={{ fontSize: 12, margin: "14px 0 6px" }}>Dispositivo</div>
              <BarList items={d.devices} value={(r) => r.incidence} label={(r) => (r.k === "mobile" ? "Mobile" : "Desktop")} format={(v) => pct(v)} />
            </Card>
            <Card title="Impacto financeiro por anunciante" sub={<>cenário provável <Tip>Participação na pressão ponderada (acima da marca ×1,5; uso explícito ×1,2). A soma dos valores é igual ao total estimado — sem dupla contagem.</Tip></>}>
              {d.finance.official.hasData ? <BarList items={d.financialRanking} value={(r) => r.extraSpend} label={(r) => r.label} format={(v) => brl(v)} onClick={(r) => nav(`/anunciantes/${r.key}`)} /> : <Note>Importe métricas oficiais do Google Ads para valorar o impacto.</Note>}
            </Card>
            <Card title="CPC × pressão diária" sub="dados oficiais × amostra">
              <PressureScatter data={d.cpcSeries} height={210} />
              <p className="faint" style={{ fontSize: 11.5, margin: "6px 0 0" }}>Correlação não implica causalidade. Ver metodologia em Inteligência Financeira.</p>
            </Card>
          </div>

          <div className="grid g2">
            <Card title="Antes e depois das notificações" sub="incidência do anunciante 30 dias antes vs. depois do 1º envio" flush>
              <Table rows={d.interventionsDetail} onRow={(r: any) => nav(`/anunciantes/${r.advertiserId}`)} empty="Nenhuma notificação enviada ainda." cols={[
                { key: "advertiser", label: "Anunciante" },
                { key: "firstSent", label: "1º envio", render: (r: any) => dt(r.firstSent) },
                { key: "before", label: "Antes", num: true, render: (r: any) => pct(r.before.incidence), sort: (r: any) => r.before.incidence },
                { key: "after", label: "Depois", num: true, render: (r: any) => pct(r.after.incidence), sort: (r: any) => r.after.incidence },
                { key: "reduction", label: "Redução", num: true, render: (r: any) => r.sufficient ? pct(r.reduction) : <span className="faint" title="Menos de 20 consultas em um dos períodos">amostra insuficiente</span> },
              ]} />
            </Card>
            <Card title="Alertas recentes" actions={<a className="btn sm ghost" onClick={() => nav("/alertas")}>Todos<ArrowRight size={14} /></a>}>
              <div className="stack">{d.alerts.map((a: any) => <div key={a.id} className="row nowrap" style={{ alignItems: "flex-start" }}><Badge tone={SEV_TONE[a.severity]}>{SEV_LABEL[a.severity]}</Badge><div style={{ minWidth: 0 }}><div className="ellipsis"><b>{a.title}</b></div><div className="faint" style={{ fontSize: 12 }}>{ago(a.created_at)} · {meta.alertTypes[a.type] || a.type}</div></div></div>)}
                {!d.alerts.length && <span className="faint">Nenhum alerta.</span>}</div>
            </Card>
          </div>
          <Card title={<span className="row"><Sparkles size={16} />Ações recomendadas</span>} sub="priorizadas por impacto">
            <div className="stack">{d.advertisers.filter((a: any) => a.score >= 40).slice(0, 5).map((a: any) => (
              <div key={a.id} className="row between" style={{ borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
                <div className="row"><ScoreBadge score={a.score} level={a.score_level} /><b>{a.name}</b><span className="faint">{pct(a.incidence)} de incidência · {a.ufs} UFs · {a.above} vezes acima da marca</span></div>
                <a className="btn sm" onClick={() => nav(`/anunciantes/${a.id}`)}>Ver evidências e agir<ArrowRight size={14} /></a>
              </div>))}
              {!d.advertisers.some((a: any) => a.score >= 40) && <span className="faint">Nenhum anunciante com impacto moderado ou superior no período.</span>}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
