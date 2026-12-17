import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

// ---------------------------------------------------------------- API
export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
export async function api<T = any>(path: string, opts: { method?: string; body?: any; raw?: boolean } = {}): Promise<T> {
  const r = await fetch(`/api${path}`, { method: opts.method || (opts.body ? "POST" : "GET"), headers: opts.body ? { "Content-Type": "application/json" } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin" });
  if (r.status === 401 && !path.startsWith("/auth")) { window.dispatchEvent(new Event("atl:unauth")); throw new ApiError("Sessão expirada", 401); }
  if (opts.raw) return r as any;
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new ApiError((data as any)?.error || `Erro ${r.status}`, r.status);
  return data as T;
}
export function useApi<T = any>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true); setError(null);
    try { const d = await api<T>(path); if (id === seq.current) setData(d); }
    catch (e: any) { if (id === seq.current) setError(e.message); }
    finally { if (id === seq.current) setLoading(false); }
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}
export const qs = (o: Record<string, any>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) continue;
    p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
};
export function download(path: string) { const a = document.createElement("a"); a.href = `/api${path}`; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); }

// ---------------------------------------------------------------- Formatação pt-BR
const TZ_KEY = "atl:tz";
export const getTz = () => localStorage.getItem(TZ_KEY) || "America/Sao_Paulo";
export const setTz = (tz: string) => localStorage.setItem(TZ_KEY, tz);
export const BR_TZS = [["America/Sao_Paulo", "Brasília (UTC−3)"], ["America/Manaus", "Amazonas (UTC−4)"], ["America/Cuiaba", "Mato Grosso (UTC−4)"], ["America/Rio_Branco", "Acre (UTC−5)"], ["America/Noronha", "Fernando de Noronha (UTC−2)"]];
export const brl = (v?: number | null, compact = false) => v === null || v === undefined || Number.isNaN(v) ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: compact || Math.abs(v) >= 1000 ? 0 : 2, notation: compact && Math.abs(v) >= 100000 ? "compact" : "standard" });
export const num = (v?: number | null, d = 0) => v === null || v === undefined || Number.isNaN(v) ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: d, minimumFractionDigits: d });
export const pct = (v?: number | null, d = 1) => v === null || v === undefined || Number.isNaN(v) ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: d, minimumFractionDigits: d })}%`;
export const dt = (iso?: string | null, tz?: string) => iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: tz || getTz(), dateStyle: "short", timeStyle: "short" }) : "—";
export const dateOnly = (iso?: string | null) => iso ? new Date(iso.length <= 10 ? iso + "T12:00:00Z" : iso).toLocaleDateString("pt-BR", { timeZone: getTz() }) : "—";
export const ago = (iso?: string | null) => {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "agora"; if (s < 3600) return `há ${Math.floor(s / 60)} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`; return `há ${Math.floor(s / 86400)} d`;
};
export const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- Contextos globais
type Meta = any;
export const AppCtx = createContext<{ user: any; meta: Meta; reloadMeta: () => void; setUser: (u: any) => void; toast: (m: string, err?: boolean) => void; theme: string; setTheme: (t: string) => void }>(null as any);
export const useApp = () => useContext(AppCtx);

export type Filters = { from: string; to: string; productIds?: number[]; keywordIds?: number[]; ufs?: string[]; regions?: string[]; devices?: string[]; hourFrom?: number; hourTo?: number; weekdays?: number[]; categories?: string[]; partnerStatuses?: string[]; includeDemo?: boolean; advertiserIds?: number[] };
const FKEY = "atl:filters";
export const defaultFilters = (): Filters => ({ from: isoDay(new Date(Date.now() - 30 * 86400000)), to: isoDay(new Date()), includeDemo: true });
const FiltersCtx = createContext<{ filters: Filters; setFilters: (f: Filters) => void; patch: (p: Partial<Filters>) => void; query: string }>(null as any);
export function FiltersProvider({ children }: { children: ReactNode }) {
  const [filters, setFiltersState] = useState<Filters>(() => {
    const url = new URLSearchParams(location.search).get("f");
    try { if (url) return { ...defaultFilters(), ...JSON.parse(decodeURIComponent(url)) }; } catch {}
    try { const s = localStorage.getItem(FKEY); if (s) return { ...defaultFilters(), ...JSON.parse(s) }; } catch {}
    return defaultFilters();
  });
  const setFilters = (f: Filters) => { setFiltersState(f); localStorage.setItem(FKEY, JSON.stringify(f)); };
  const patch = (p: Partial<Filters>) => setFilters({ ...filters, ...p });
  const query = useMemo(() => qs(filters as any), [filters]);
  return <FiltersCtx.Provider value={{ filters, setFilters, patch, query }}>{children}</FiltersCtx.Provider>;
}
export const useFilters = () => useContext(FiltersCtx);
export const shareFiltersUrl = (f: Filters, path = location.pathname) => `${location.origin}${path}?f=${encodeURIComponent(JSON.stringify(f))}`;

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}
export const canEdit = (u: any) => u && ["admin", "marketing", "juridico"].includes(u.role);
