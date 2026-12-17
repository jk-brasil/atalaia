import { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, AreaChart, Area, BarChart, Bar, Cell, ScatterChart, Scatter, ZAxis } from "recharts";
import { geoMercator, geoPath } from "d3-geo";
import { WEEKDAYS, pct, num, dateOnly } from "./lib";
import { Empty } from "./ui";

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];
const SEQ = ["var(--seq-0)", "var(--seq-1)", "var(--seq-2)", "var(--seq-3)", "var(--seq-4)", "var(--seq-5)", "var(--seq-6)", "var(--seq-7)"];
const axis = { stroke: "var(--text-3)", fontSize: 11, tickLine: false, axisLine: false } as const;

function ChartTip({ active, payload, label, fmt, labelFmt }: any) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tip"><div className="ct-h">{labelFmt ? labelFmt(label) : label}</div>
    {payload.map((p: any) => <div key={p.dataKey} className="ct-r"><span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: p.color }} />{p.name}</span><b>{fmt ? fmt(p.value, p.dataKey) : p.value}</b></div>)}</div>;
}

/** Série temporal: uma métrica por gráfico (sem eixo duplo). */
export function TimeChart({ data, keys, height = 220, fmt = (v: number) => num(v), area }: { data: any[]; keys: { key: string; name: string; color?: string }[]; height?: number; fmt?: (v: number, k?: string) => string; area?: boolean }) {
  if (!data?.length) return <Empty>Sem dados no período.</Empty>;
  const C: any = area ? AreaChart : LineChart;
  return (
    <div>
      {keys.length > 1 && <div className="row" style={{ gap: 14, fontSize: 12, marginBottom: 6 }}>{keys.map((k, i) => <span key={k.key} className="row" style={{ gap: 6 }}><span className="dot" style={{ background: k.color || SERIES[i] }} />{k.name}</span>)}</div>}
      <ResponsiveContainer width="100%" height={height}>
        <C data={data} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey="date" {...axis} tickFormatter={(d) => (String(d).length === 10 ? dateOnly(d).slice(0, 5) : d)} minTickGap={24} />
          <YAxis {...axis} tickFormatter={(v) => fmt(v)} width={56} />
          <Tooltip content={<ChartTip fmt={fmt} labelFmt={(d: string) => (String(d).length === 10 ? dateOnly(d) : d)} />} cursor={{ stroke: "var(--border-strong)" }} />
          {keys.map((k, i) => area
            ? <Area key={k.key} type="monotone" dataKey={k.key} name={k.name} stroke={k.color || SERIES[i]} fill={k.color || SERIES[i]} fillOpacity={0.12} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
            : <Line key={k.key} type="monotone" dataKey={k.key} name={k.name} stroke={k.color || SERIES[i]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />)}
        </C>
      </ResponsiveContainer>
    </div>
  );
}

export function VBars({ data, x, y, name, fmt = (v: number) => num(v), height = 200, color = "var(--s1)" }: { data: any[]; x: string; y: string; name: string; fmt?: (v: number) => string; height?: number; color?: string }) {
  if (!data?.length) return <Empty>Sem dados.</Empty>;
  return <ResponsiveContainer width="100%" height={height}><BarChart data={data} margin={{ top: 6, right: 8, left: -8, bottom: 0 }}>
    <CartesianGrid stroke="var(--grid)" vertical={false} /><XAxis dataKey={x} {...axis} /><YAxis {...axis} tickFormatter={fmt} width={56} />
    <Tooltip content={<ChartTip fmt={fmt} />} cursor={{ fill: "var(--surface-3)" }} />
    <Bar dataKey={y} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} />
  </BarChart></ResponsiveContainer>;
}

export function PressureScatter({ data, height = 220 }: { data: { date: string; cpc: number; pressure: number }[]; height?: number }) {
  if (!data?.length) return <Empty>Sem dias com dados oficiais e amostrais simultâneos.</Empty>;
  return <ResponsiveContainer width="100%" height={height}><ScatterChart margin={{ top: 6, right: 12, left: -8, bottom: 4 }}>
    <CartesianGrid stroke="var(--grid)" />
    <XAxis type="number" dataKey="pressure" name="Pressão" {...axis} tickFormatter={(v) => v.toFixed(2)} label={{ value: "Pressão competitiva (anúncios/consulta)", position: "insideBottom", offset: -2, fontSize: 11, fill: "var(--text-3)" }} height={36} />
    <YAxis type="number" dataKey="cpc" name="CPC" {...axis} tickFormatter={(v) => `R$${v.toFixed(1)}`} width={56} />
    <ZAxis range={[60, 60]} />
    <Tooltip content={({ active, payload }: any) => active && payload?.length ? <div className="chart-tip"><div className="ct-h">{dateOnly(payload[0].payload.date)}</div><div className="ct-r">CPC <b>R$ {payload[0].payload.cpc.toFixed(2)}</b></div><div className="ct-r">Pressão <b>{payload[0].payload.pressure.toFixed(3)}</b></div></div> : null} />
    <Scatter data={data} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
  </ScatterChart></ResponsiveContainer>;
}

let geoCache: any = null;
/** Mapa coroplético do Brasil por UF (escala sequencial de um matiz, 8 passos). */
export function BrazilMap({ data, metric = "incidence", onSelect, selected = [], height = 360 }: { data: any[]; metric?: string; onSelect?: (uf: string) => void; selected?: string[]; height?: number }) {
  const [geo, setGeo] = useState<any>(geoCache);
  const [hover, setHover] = useState<any>(null);
  useEffect(() => { if (!geo) fetch("/br-states.json").then((r) => r.json()).then((g) => { geoCache = g; setGeo(g); }); }, []);
  const byUf = useMemo(() => new Map(data.map((d) => [d.key, d])), [data]);
  const max = Math.max(...data.map((d) => d[metric] || 0), 0.0001);
  const W = 460, H = 440;
  const path = useMemo(() => (geo ? geoPath(geoMercator().fitSize([W, H], geo)) : null), [geo]);
  if (!geo || !path) return <div className="skel" style={{ height }} />;
  const step = (v: number) => (v <= 0 ? "var(--surface-3)" : SEQ[Math.min(7, 1 + Math.floor((v / max) * 6.999))]);
  return (
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height, display: "block" }} role="img" aria-label="Mapa de incidência por estado">
        {geo.features.map((f: any) => {
          const uf = f.properties.sigla, d = byUf.get(uf);
          const sel = selected.includes(uf);
          return <path key={uf} d={path(f) || ""} fill={d ? step(d[metric]) : "var(--surface-3)"} stroke={sel ? "var(--text)" : "var(--surface)"} strokeWidth={sel ? 2 : 1}
            style={{ cursor: onSelect ? "pointer" : undefined }} onMouseEnter={() => setHover({ uf, name: f.properties.name, d })} onMouseLeave={() => setHover(null)} onClick={() => onSelect?.(uf)}>
            <title>{`${f.properties.name}: ${d ? pct(d.incidence) + " de incidência em " + num(d.runs) + " consultas" : "sem consultas"}`}</title></path>;
        })}
      </svg>
      {hover && <div className="chart-tip" style={{ position: "absolute", top: 8, left: 8 }}><div className="ct-h">{hover.name} ({hover.uf})</div>
        {hover.d ? <><div className="ct-r">Incidência <b>{pct(hover.d.incidence)}</b></div><div className="ct-r">Consultas <b>{num(hover.d.runs)}</b></div><div className="ct-r">Ocorrências <b>{num(hover.d.occurrences)}</b></div><div className="ct-r">Anunciantes <b>{hover.d.advertisers}</b></div></> : <div className="faint">Sem consultas no período</div>}</div>}
      <div className="row" style={{ gap: 4, fontSize: 11, color: "var(--text-3)", justifyContent: "flex-end" }}>
        <span>0%</span>{SEQ.slice(1).map((c, i) => <span key={i} style={{ width: 18, height: 8, background: c, borderRadius: 2 }} />)}<span>{pct(max, 0)}</span><span style={{ marginLeft: 8 }}><span style={{ display: "inline-block", width: 10, height: 8, background: "var(--surface-3)", borderRadius: 2 }} /> sem amostra</span>
      </div>
    </div>
  );
}

/** Matriz dia da semana × hora local (incidência). */
export function HeatMatrix({ data }: { data: { weekday: number; hour: number; runs: number; incidence: number }[] }) {
  if (!data?.length) return <Empty>Sem dados.</Empty>;
  const map = new Map(data.map((d) => [`${d.weekday}-${d.hour}`, d]));
  const max = Math.max(...data.map((d) => d.incidence), 0.0001);
  return (
    <div>
      <div className="heat" role="grid" aria-label="Incidência por dia e hora">
        <div />{Array.from({ length: 24 }, (_, h) => <div key={h} className="lbl" style={{ justifyContent: "center" }}>{h % 3 === 0 ? h : ""}</div>)}
        {WEEKDAYS.map((w, wi) => [<div key={w} className="lbl">{w}</div>, ...Array.from({ length: 24 }, (_, h) => {
          const d = map.get(`${wi}-${h}`);
          const bg = !d ? "var(--surface-3)" : SEQ[Math.min(7, 1 + Math.floor((d.incidence / max) * 6.999))];
          return <div key={`${wi}-${h}`} className="cell" style={{ background: d && d.incidence === 0 ? "var(--seq-0)" : bg }} title={d ? `${w} ${h}h: ${pct(d.incidence)} de incidência (${d.runs} consultas)` : `${w} ${h}h: sem consultas`} />;
        })])}
      </div>
      <div className="row faint" style={{ fontSize: 11, marginTop: 6, justifyContent: "flex-end", gap: 4 }}>Hora local do município · menor<span style={{ width: 60, height: 8, borderRadius: 2, background: "linear-gradient(90deg, var(--seq-1), var(--seq-7))" }} />maior incidência</div>
    </div>
  );
}

const LEVELS: [string, string][] = [["Crítico", "#dc3c3d"], ["Alto", "#f18a59"], ["Moderado", "#fbb315"], ["Baixo", "var(--s1)"], ["Residual", "var(--text-3)"]];
export function LevelBar({ data }: { data: { k: string; n: number }[] }) {
  const total = data.reduce((a, d) => a + d.n, 0);
  if (!total) return <Empty>Sem anunciantes pontuados.</Empty>;
  return <div className="stack">
    <div style={{ display: "flex", height: 14, borderRadius: 4, overflow: "hidden", gap: 2 }}>{LEVELS.map(([l, c]) => { const n = data.find((d) => d.k === l)?.n || 0; return n ? <div key={l} style={{ flex: n, background: c }} title={`${l}: ${n}`} /> : null; })}</div>
    <div className="row" style={{ gap: 14, fontSize: 12 }}>{LEVELS.map(([l, c]) => <span key={l} className="row" style={{ gap: 6 }}><span className="dot" style={{ background: c }} />{l} <b>{data.find((d) => d.k === l)?.n || 0}</b></span>)}</div>
  </div>;
}

export function HBarChart({ data, x, y, fmt = (v: number) => num(v), height }: { data: any[]; x: string; y: string; fmt?: (v: number) => string; height?: number }) {
  if (!data?.length) return <Empty>Sem dados.</Empty>;
  return <ResponsiveContainer width="100%" height={height || Math.max(120, data.length * 30)}><BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
    <XAxis type="number" {...axis} tickFormatter={fmt} /><YAxis type="category" dataKey={y} {...axis} width={150} />
    <Tooltip content={<ChartTip fmt={fmt} />} cursor={{ fill: "var(--surface-3)" }} />
    <Bar dataKey={x} name="Valor" radius={[0, 4, 4, 0]} maxBarSize={18}>{data.map((_, i) => <Cell key={i} fill="var(--s1)" />)}</Bar>
  </BarChart></ResponsiveContainer>;
}
