import { Link2, RotateCcw } from "lucide-react";
import { useApp, useFilters, defaultFilters, shareFiltersUrl, isoDay, WEEKDAYS } from "./lib";
import { MultiSelect, Button } from "./ui";

const PRESETS: [number, string][] = [[1, "24h"], [7, "7d"], [30, "30d"], [90, "90d"]];

/** Barra de filtros global, combinável e persistente (localStorage + URL compartilhável). */
export function FilterBar({ extra, compact }: { extra?: React.ReactNode; compact?: boolean }) {
  const { meta, toast } = useApp();
  const { filters: f, patch, setFilters } = useFilters();
  const days = Math.round((new Date(f.to).getTime() - new Date(f.from).getTime()) / 86400000);
  const setDays = (d: number) => patch({ from: isoDay(new Date(Date.now() - d * 86400000)), to: isoDay(new Date()) });
  if (!meta) return null;
  return (
    <div className="filterbar" role="search" aria-label="Filtros">
      <div className="seg">{PRESETS.map(([d, l]) => <button key={d} className={days === d ? "on" : ""} onClick={() => setDays(d)}>{l}</button>)}</div>
      <input type="date" className="input sm" value={f.from.slice(0, 10)} max={f.to} onChange={(e) => patch({ from: e.target.value })} aria-label="De" />
      <span className="faint">a</span>
      <input type="date" className="input sm" value={f.to.slice(0, 10)} min={f.from} onChange={(e) => patch({ to: e.target.value })} aria-label="Até" />
      <span className="sep" />
      <MultiSelect label="Produtos" options={meta.products.map((p: any) => ({ value: p.id, label: p.name }))} value={f.productIds} onChange={(v) => patch({ productIds: v })} />
      <MultiSelect label="Palavras" searchable options={meta.keywords.map((k: any) => ({ value: k.id, label: k.term }))} value={f.keywordIds} onChange={(v) => patch({ keywordIds: v })} />
      <MultiSelect label="Regiões" options={meta.regions.map((r: string) => ({ value: r, label: r }))} value={f.regions} onChange={(v) => patch({ regions: v })} />
      <MultiSelect label="Estados" searchable options={meta.states.map((s: any) => ({ value: s.uf, label: `${s.uf} — ${s.name}` }))} value={f.ufs} onChange={(v) => patch({ ufs: v })} />
      <MultiSelect label="Dispositivo" options={[{ value: "desktop", label: "Desktop" }, { value: "mobile", label: "Mobile" }]} value={f.devices} onChange={(v) => patch({ devices: v })} />
      {!compact && <>
        <MultiSelect label="Dias" options={WEEKDAYS.map((w, i) => ({ value: i, label: w }))} value={f.weekdays} onChange={(v) => patch({ weekdays: v })} />
        <select className="input sm" aria-label="Faixa horária" value={f.hourFrom !== undefined ? `${f.hourFrom}-${f.hourTo}` : ""} onChange={(e) => { const v = e.target.value; if (!v) patch({ hourFrom: undefined, hourTo: undefined }); else { const [a, b] = v.split("-").map(Number); patch({ hourFrom: a, hourTo: b }); } }}>
          <option value="">Todas as horas</option>
          {[[0, 6], [7, 10], [7, 12], [8, 18], [12, 14], [18, 23]].map(([a, b]) => <option key={`${a}-${b}`} value={`${a}-${b}`}>{`${a}h–${b}h (local)`}</option>)}
        </select>
        <MultiSelect label="Categoria" options={Object.entries(meta.categories).map(([k, v]) => ({ value: k, label: v as string }))} value={f.categories} onChange={(v) => patch({ categories: v })} />
        <MultiSelect label="Status do canal" options={Object.entries(meta.partnerStatus).map(([k, v]: any) => ({ value: k, label: v.label }))} value={f.partnerStatuses} onChange={(v) => patch({ partnerStatuses: v })} />
      </>}
      {meta.demoData && <label className="check" title="Dados sintéticos de demonstração"><input type="checkbox" checked={!!f.includeDemo} onChange={(e) => patch({ includeDemo: e.target.checked })} />Incluir demonstração</label>}
      {extra}
      <span style={{ marginLeft: "auto" }} className="row">
        <Button size="sm" tone="ghost" icon={<Link2 size={14} />} onClick={() => { navigator.clipboard?.writeText(shareFiltersUrl(f)); toast("Link com os filtros copiado"); }}>Compartilhar</Button>
        <Button size="sm" tone="ghost" icon={<RotateCcw size={14} />} onClick={() => setFilters(defaultFilters())}>Limpar</Button>
      </span>
    </div>
  );
}
