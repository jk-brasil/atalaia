import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Info, Inbox, X, Check, Columns3, ShieldAlert, CircleCheck, CircleAlert, OctagonAlert } from "lucide-react";

export const Card = ({ title, sub, actions, children, flush, className = "", id }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string; id?: string }) => (
  <section className={`card ${className}`} id={id}>
    {(title || actions) && <div className="card-h"><h2>{title}{sub && <span className="sub">{sub}</span>}</h2>{actions && <div className="row">{actions}</div>}</div>}
    <div className={`card-b ${flush ? "flush" : ""}`}>{children}</div>
  </section>
);

export const Tip = ({ children }: { children: ReactNode }) => (
  <span className="tip" tabIndex={0} aria-label="Definição"><Info /><span className="tip-body" role="tooltip">{children}</span></span>
);

const KIND_LABEL: Record<string, string> = { amostral: "amostral", oficial: "oficial", estimado: "estimativa", operacional: "operacional" };
export function Stat({ label, value, foot, def, kind, onClick, loading }: { label: string; value: ReactNode; foot?: ReactNode; def?: { def: string; method: string }; kind?: string; onClick?: () => void; loading?: boolean }) {
  return (
    <div className={`card stat ${onClick ? "link" : ""}`} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={(e) => e.key === "Enter" && onClick?.()}>
      <div className="label"><span className="lt" title={label}>{label}</span>{def && <Tip><b>{label}</b><br />{def.def}<br /><span style={{ opacity: .75 }}>Cálculo: {def.method}</span></Tip>}{kind && <span className="kind-tag">{KIND_LABEL[kind] || kind}</span>}</div>
      <div className="value">{loading ? <div className="skel" style={{ height: 28, width: 90 }} /> : value}</div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  );
}

export const Badge = ({ tone = "", children, title }: { tone?: string; children: ReactNode; title?: string }) => <span className={`badge ${tone}`} title={title}>{children}</span>;

const LEVEL_TONE: Record<string, string> = { Crítico: "crit", Alto: "serious", Moderado: "warn", Baixo: "info", Residual: "" };
const LEVEL_ICON: Record<string, any> = { Crítico: OctagonAlert, Alto: ShieldAlert, Moderado: CircleAlert, Baixo: CircleCheck, Residual: CircleCheck };
export function ScoreBadge({ score, level }: { score?: number | null; level?: string | null }) {
  if (score === null || score === undefined) return <span className="faint">—</span>;
  const I = LEVEL_ICON[level || ""] || CircleAlert;
  return <Badge tone={LEVEL_TONE[level || ""]}><I />{Math.round(score)} · {level}</Badge>;
}
export const SEV_TONE: Record<string, string> = { critica: "crit", alta: "serious", media: "warn", baixa: "info" };
export const SEV_LABEL: Record<string, string> = { critica: "Crítica", alta: "Alta", media: "Média", baixa: "Baixa" };

export function Button({ children, tone, size, icon, loading, ...p }: any) {
  return <button className={`btn ${tone || ""} ${size || ""} ${icon && !children ? "icon" : ""}`} disabled={loading || p.disabled} {...p}>{loading ? <span className="spin" /> : icon}{children}</button>;
}
export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;

export function Seg({ value, onChange, options }: { value: any; onChange: (v: any) => void; options: [any, string][] }) {
  return <div className="seg" role="radiogroup">{options.map(([v, l]) => <button key={String(v)} role="radio" aria-checked={v === value} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

export function useOutside(ref: any, fn: () => void) {
  useEffect(() => { const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target)) fn(); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, [ref, fn]);
}
export function MultiSelect<T extends string | number>({ label, options, value = [], onChange, searchable }: { label: string; options: { value: T; label: string }[]; value?: T[]; onChange: (v: T[]) => void; searchable?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(false));
  const shown = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()));
  const text = !value.length ? label : value.length === 1 ? options.find((o) => o.value === value[0])?.label || label : `${label}: ${value.length}`;
  return (
    <div className="ms" ref={ref}>
      <button className={`ms-btn ${value.length ? "on" : ""}`} onClick={() => setOpen(!open)} aria-expanded={open}><span>{text}</span><ChevronDown size={14} /></button>
      {open && <div className="pop">
        {(searchable || options.length > 10) && <input className="input" autoFocus placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />}
        {value.length > 0 && <div className="pop-item faint" onClick={() => onChange([])}><X size={14} />Limpar seleção</div>}
        {shown.map((o) => { const on = value.includes(o.value); return <div key={String(o.value)} className="pop-item" onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}><span style={{ width: 16 }}>{on && <Check size={14} />}</span>{o.label}</div>; })}
        {!shown.length && <div className="pop-item faint">Nada encontrado</div>}
      </div>}
    </div>
  );
}

export const Empty = ({ children, icon }: { children: ReactNode; icon?: ReactNode }) => <div className="empty">{icon || <Inbox />}<div>{children}</div></div>;
export const ErrorBox = ({ error, retry }: { error: string; retry?: () => void }) => <div className="err-box" role="alert"><AlertTriangle size={16} /><div style={{ flex: 1 }}>{error}</div>{retry && <button className="btn sm" onClick={retry}>Tentar novamente</button>}</div>;
export const Note = ({ tone = "", children, icon }: { tone?: string; children: ReactNode; icon?: ReactNode }) => <div className={`note ${tone}`}>{icon || <Info />}<div>{children}</div></div>;
export const Skeleton = ({ h = 16, w = "100%" }: { h?: number; w?: any }) => <div className="skel" style={{ height: h, width: w }} />;
export function Loading({ rows = 4 }: { rows?: number }) { return <div className="stack">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} h={18} w={`${90 - i * 8}%`} />)}</div>; }

export function Tabs({ tabs, value, onChange }: { tabs: [string, ReactNode][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} className={k === value ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

export function Drawer({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  return <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className="drawer" role="dialog" aria-modal style={wide ? { width: "min(1100px, 98vw)" } : undefined}><div className="dh"><h2>{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Fechar"><X /></button></div><div className="db">{children}</div>{footer && <div className="df">{footer}</div>}</div></div>;
}
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  return <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}><div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal><div className="dh"><h2>{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Fechar"><X /></button></div><div className="db">{children}</div>{footer && <div className="df">{footer}</div>}</div></div>;
}

export type Col<T> = { key: string; label: ReactNode; render?: (r: T) => ReactNode; sort?: (r: T) => any; num?: boolean; hidden?: boolean; width?: number | string; className?: string };
/** Tabela com ordenação, seleção de colunas (persistida) e clique na linha. */
export function Table<T extends Record<string, any>>({ rows, cols, onRow, id, empty = "Nenhum registro para os filtros atuais.", selected, maxHeight, initialSort }: { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; id?: string; empty?: ReactNode; selected?: (r: T) => boolean; maxHeight?: number; initialSort?: [string, "asc" | "desc"] }) {
  const [sort, setSort] = useState<[string, "asc" | "desc"] | null>(initialSort || null);
  const storeKey = id ? `atl:cols:${id}` : null;
  const [hidden, setHidden] = useState<string[]>(() => { try { return storeKey ? JSON.parse(localStorage.getItem(storeKey) || "null") ?? cols.filter((c) => c.hidden).map((c) => c.key) : cols.filter((c) => c.hidden).map((c) => c.key); } catch { return []; } });
  const [colMenu, setColMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setColMenu(false));
  const visible = cols.filter((c) => !hidden.includes(c.key));
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const c = cols.find((x) => x.key === sort[0]);
    const get = c?.sort || ((r: T) => r[sort[0]]);
    return [...rows].sort((a, b) => { const x = get(a), y = get(b); const r = x === y ? 0 : x === null || x === undefined ? 1 : y === null || y === undefined ? -1 : x > y ? 1 : -1; return sort[1] === "asc" ? r : -r; });
  }, [rows, sort, cols]);
  const toggle = (k: string) => { const next = hidden.includes(k) ? hidden.filter((h) => h !== k) : [...hidden, k]; setHidden(next); if (storeKey) localStorage.setItem(storeKey, JSON.stringify(next)); };
  return (
    <div style={{ position: "relative" }}>
      {id && <div ref={ref} style={{ display: "flex", justifyContent: "flex-end", padding: "2px 6px", position: "relative", zIndex: 3 }}>
        <button className="btn sm ghost" onClick={() => setColMenu(!colMenu)} aria-label="Colunas"><Columns3 size={14} />Colunas</button>
        {colMenu && <div className="pop" style={{ left: "auto", right: 0 }}>{cols.map((c) => <div key={c.key} className="pop-item" onClick={() => toggle(c.key)}><span style={{ width: 16 }}>{!hidden.includes(c.key) && <Check size={14} />}</span>{c.label}</div>)}</div>}
      </div>}
      <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table className="t">
          <thead><tr>{visible.map((c) => <th key={c.key} className={`sortable ${c.num ? "num" : ""}`} style={{ width: c.width }} onClick={() => setSort(sort?.[0] === c.key ? [c.key, sort[1] === "asc" ? "desc" : "asc"] : [c.key, "desc"])} aria-sort={sort?.[0] === c.key ? (sort[1] === "asc" ? "ascending" : "descending") : undefined}>
            {c.label}{sort?.[0] === c.key && (sort[1] === "asc" ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}</th>)}</tr></thead>
          <tbody>
            {sorted.map((r, i) => <tr key={r.id ?? i} className={`${onRow ? "click" : ""} ${selected?.(r) ? "sel" : ""}`} onClick={() => onRow?.(r)}>{visible.map((c) => <td key={c.key} className={`${c.num ? "num" : ""} ${c.className || ""}`}>{c.render ? c.render(r) : r[c.key] ?? "—"}</td>)}</tr>)}
          </tbody>
        </table>
        {!rows.length && <Empty>{empty}</Empty>}
      </div>
    </div>
  );
}

export function BarList({ items, value, label, format, color = "var(--s1)", onClick, max }: { items: any[]; value: (r: any) => number; label: (r: any) => ReactNode; format: (v: number, r: any) => ReactNode; color?: string | ((r: any) => string); onClick?: (r: any) => void; max?: number }) {
  const m = max ?? Math.max(...items.map(value), 0.0001);
  if (!items.length) return <Empty>Sem dados no período.</Empty>;
  return <div>{items.map((r, i) => (
    <div key={i} className="bar-row" style={{ cursor: onClick ? "pointer" : undefined }} onClick={() => onClick?.(r)} title={typeof label(r) === "string" ? (label(r) as string) : undefined}>
      <div className="ellipsis">{label(r)}</div>
      <div className="bar-track"><div className="bar-fill" style={{ width: `${(value(r) / m) * 100}%`, background: typeof color === "function" ? color(r) : color }} /></div>
      <div className="num" style={{ minWidth: 64 }}>{format(value(r), r)}</div>
    </div>))}</div>;
}

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
    const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/_(.+?)_/g, "<i>$1</i>").replace(/`(.+?)`/g, "<code>$1</code>");
    const lines = text.split("\n");
    let out = "", list: string | null = null;
    for (const l of lines) {
      const ul = l.match(/^\s*[-•]\s+(.*)/), ol = l.match(/^\s*\d+\.\s+(.*)/);
      if (ul || ol) { const t = ul ? "ul" : "ol"; if (list !== t) { if (list) out += `</${list}>`; out += `<${t}>`; list = t; } out += `<li>${inline((ul || ol)![1])}</li>`; continue; }
      if (list) { out += `</${list}>`; list = null; }
      if (l.match(/^#{1,3}\s/)) out += `<p><b>${inline(l.replace(/^#+\s/, ""))}</b></p>`;
      else if (l.trim()) out += `<p>${inline(l)}</p>`;
    }
    if (list) out += `</${list}>`;
    return out;
  }, [text]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
