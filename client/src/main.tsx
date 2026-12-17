import { StrictMode, useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, NavLink, useNavigate, useLocation, Navigate } from "react-router-dom";
import { LayoutDashboard, Radar, KeyRound, LineChart, Building2, FileCheck2, Handshake, Inbox, Mail, FileSignature, Wallet, Bot, FileBarChart, Bell, Settings, ShieldCheck, Search, Moon, Sun, LogOut, Menu, FlaskConical, Briefcase, MousePointerClick, Workflow } from "lucide-react";
import "./styles.css";
import { api, AppCtx, FiltersProvider, useApp, BR_TZS, getTz, setTz, useDebounced } from "./lib";
import { Button, Loading, Field } from "./ui";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Monitoring = lazy(() => import("./pages/Monitoring"));
const Keywords = lazy(() => import("./pages/Keywords"));
const Intelligence = lazy(() => import("./pages/Intelligence"));
const Advertisers = lazy(() => import("./pages/Advertisers"));
const AdvertiserDetail = lazy(() => import("./pages/AdvertiserDetail"));
const Evidence = lazy(() => import("./pages/Evidence"));
const Partners = lazy(() => import("./pages/Partners"));
const Approvals = lazy(() => import("./pages/Approvals"));
const Cases = lazy(() => import("./pages/Cases"));
const Agreements = lazy(() => import("./pages/Agreements"));
const Finance = lazy(() => import("./pages/Finance"));
const Assistant = lazy(() => import("./pages/Assistant"));
const Reports = lazy(() => import("./pages/Reports"));
const Alerts = lazy(() => import("./pages/Alerts"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const Audit = lazy(() => import("./pages/Audit"));
const Assisted = lazy(() => import("./pages/Assisted"));
const Automation = lazy(() => import("./pages/Automation"));

const NAV: [string, [string, string, any, string?][]][] = [
  ["Visão geral", [["/", "Painel executivo", LayoutDashboard], ["/assistente", "Assistente de IA", Bot]]],
  ["Monitoramento", [["/monitoramento", "Monitoramento", Radar], ["/fontes-automaticas", "Fontes automáticas", Workflow], ["/coleta-assistida", "Coleta assistida", MousePointerClick], ["/palavras-chave", "Palavras-chave", KeyRound], ["/evidencias", "Evidências", FileCheck2]]],
  ["Inteligência", [["/inteligencia", "Inteligência competitiva", LineChart], ["/anunciantes", "Anunciantes", Building2], ["/financeiro", "Inteligência financeira", Wallet]]],
  ["Ação", [["/aprovacoes", "Central de aprovações", Inbox, "approvals"], ["/casos", "Casos e comunicações", Mail], ["/acordos", "Acordos e reincidências", FileSignature], ["/canais", "Canais e parceiros", Handshake]]],
  ["Gestão", [["/relatorios", "Relatórios", FileBarChart], ["/alertas", "Alertas", Bell, "alerts"], ["/configuracoes", "Configurações", Settings], ["/auditoria", "Auditoria e saúde", ShieldCheck]]],
];

function Login({ onLogin }: { onLogin: (u: any) => void }) {
  const [email, setEmail] = useState(""), [password, setPassword] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api("/auth/login", { body: { email, password } }); onLogin(r.user); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form className="card stack lg" onSubmit={submit}>
        <div className="logo" style={{ padding: 0 }}><div className="logo-mark">A</div><div>Atalaia<small>Proteção de marca e inteligência competitiva</small></div></div>
        <Field label="E-mail"><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
        <Field label="Senha"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        {err && <div className="err-box" role="alert">{err}</div>}
        <Button tone="primary" type="submit" loading={busy}>Entrar</Button>
        <p className="faint" style={{ fontSize: 12, margin: 0 }}>Acesso restrito. Todas as ações são registradas em trilha de auditoria.</p>
      </form>
    </div>
  );
}

const TYPE_PATH: Record<string, (id: any) => string> = { anunciante: (id) => `/anunciantes/${id}`, palavra: () => `/palavras-chave`, evidencia: (id) => `/evidencias?id=${id}`, caso: (id) => `/casos?id=${id}`, municipio: (id) => `/inteligencia?ibge=${id}`, pagina: (p) => p };
function CommandK({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState<any[]>([]); const [i, setI] = useState(0);
  const dq = useDebounced(q, 200); const nav = useNavigate();
  const pages = NAV.flatMap(([, items]) => items).filter(([, l]) => !q || l.toLowerCase().includes(q.toLowerCase())).slice(0, 5).map(([p, l]) => ({ id: p, label: l, sub: "página", type: "pagina" }));
  useEffect(() => { if (dq.length < 2) { setRes([]); return; } api(`/search?q=${encodeURIComponent(dq)}`).then(setRes).catch(() => setRes([])); }, [dq]);
  const items = [...pages, ...res];
  const go = (it: any) => { nav(TYPE_PATH[it.type](it.id)); onClose(); };
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={{ alignSelf: "flex-start", marginTop: "12vh", width: 600 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Pesquisa global">
        <div className="dh"><Search size={16} /><input autoFocus className="input" style={{ border: 0, flex: 1, boxShadow: "none" }} placeholder="Buscar anunciantes, palavras, evidências (ID/SHA-256), casos, municípios, páginas…" value={q}
          onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={(e) => { if (e.key === "ArrowDown") setI(Math.min(items.length - 1, i + 1)); if (e.key === "ArrowUp") setI(Math.max(0, i - 1)); if (e.key === "Enter" && items[i]) go(items[i]); if (e.key === "Escape") onClose(); }} /></div>
        <div className="db" style={{ maxHeight: 420, padding: 8 }}>
          {items.map((it, k) => <div key={`${it.type}-${it.id}`} className={`cmdk-item ${k === i ? "on" : ""}`} onMouseEnter={() => setI(k)} onClick={() => go(it)}><span className="badge">{it.type}</span><span className="ellipsis">{it.label}</span><span className="faint ellipsis" style={{ marginLeft: "auto" }}>{it.sub}</span></div>)}
          {!items.length && <div className="faint" style={{ padding: 12 }}>Digite ao menos 2 caracteres.</div>}
        </div>
      </div>
    </div>
  );
}

function Layout() {
  const { user, meta, theme, setTheme, setUser } = useApp();
  const [cmd, setCmd] = useState(false); const [tz, setTzState] = useState(getTz()); const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd(true); } }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);
  useEffect(() => setOpen(false), [loc.pathname]);
  const badge = (k?: string) => k === "approvals" ? meta?.counts.pendingApprovals : k === "alerts" ? meta?.counts.unreadAlerts : 0;
  const brand = meta?.branding || {};
  return (
    <div className={`app ${open ? "nav-open" : ""}`}>
      <aside className={`sidebar ${open ? "open" : ""}`} aria-label="Navegação principal">
        <div className="logo">{brand.logoUrl ? <img src={brand.logoUrl} alt="" style={{ height: 28 }} /> : <div className="logo-mark">{brand.logoText || (brand.productName || "A")[0]}</div>}<div>{brand.productName || "Atalaia"}<small>{brand.company || "Proteção de marca"}</small></div></div>
        {NAV.map(([sec, items]) => <nav key={sec}><div className="nav-sec">{sec}</div>
          {items.map(([to, label, Icon, b]) => <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}><Icon />{label}{!!badge(b) && <span className="nav-badge">{badge(b)}</span>}</NavLink>)}</nav>)}
        <div style={{ marginTop: "auto", padding: "12px 10px 0", fontSize: 12 }} className="faint">
          <div className="row between"><span className="ellipsis">{user.name}</span><span className="badge">{user.role}</span></div>
        </div>
      </aside>
      <div className="main">
        {meta?.demoData && !meta?.realData && <div className="demo-banner" role="status"><FlaskConical size={16} /><span>Ambiente com <b>dados sintéticos de demonstração</b> (anunciantes fictícios .example). Nenhum dado aqui representa observação real do Google. Configure um fornecedor SERP para coleta real.</span></div>}
        <header className="topbar">
          <button className="btn icon ghost menu-btn" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={18} /></button>
          <button className="search-trigger" onClick={() => setCmd(true)}><Search size={14} />Buscar em toda a plataforma<kbd>Ctrl K</kbd></button>
          <div className="row" style={{ marginLeft: "auto" }}>
            <select className="input sm" value={tz} onChange={(e) => { setTz(e.target.value); setTzState(e.target.value); location.reload(); }} aria-label="Fuso horário de exibição" title="Fuso horário de exibição">{BR_TZS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <Button tone="ghost" icon={theme === "dark" ? <Sun size={16} /> : <Moon size={16} />} onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Alternar tema" />
            <NavLink to="/alertas" className="btn icon ghost" aria-label="Alertas" style={{ position: "relative" }}><Bell size={16} />{!!meta?.counts.unreadAlerts && <span className="nav-badge" style={{ position: "absolute", top: -4, right: -6 }}>{meta.counts.unreadAlerts}</span>}</NavLink>
            <Button tone="ghost" icon={<LogOut size={16} />} onClick={async () => { await api("/auth/logout", { body: {} }); setUser(null); }} aria-label="Sair" />
          </div>
        </header>
        <main className="content" id="conteudo">
          <Suspense fallback={<Loading rows={6} />}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/monitoramento" element={<Monitoring />} />
              <Route path="/palavras-chave" element={<Keywords />} />
              <Route path="/inteligencia" element={<Intelligence />} />
              <Route path="/anunciantes" element={<Advertisers />} />
              <Route path="/anunciantes/:id" element={<AdvertiserDetail />} />
              <Route path="/evidencias" element={<Evidence />} />
              <Route path="/canais" element={<Partners />} />
              <Route path="/aprovacoes" element={<Approvals />} />
              <Route path="/casos" element={<Cases />} />
              <Route path="/acordos" element={<Agreements />} />
              <Route path="/financeiro" element={<Finance />} />
              <Route path="/assistente" element={<Assistant />} />
              <Route path="/relatorios" element={<Reports />} />
              <Route path="/alertas" element={<Alerts />} />
              <Route path="/configuracoes" element={<SettingsPage />} />
              <Route path="/auditoria" element={<Audit />} />
              <Route path="/coleta-assistida" element={<Assisted />} />
              <Route path="/fontes-automaticas" element={<Automation />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </Suspense>
        </main>
      </div>
      {cmd && <CommandK onClose={() => setCmd(false)} />}
    </div>
  );
}

function App() {
  const [user, setUser] = useState<any>(undefined);
  const [meta, setMeta] = useState<any>(null);
  const [theme, setThemeState] = useState(() => localStorage.getItem("atl:theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [toasts, setToasts] = useState<{ id: number; m: string; err?: boolean }[]>([]);
  const tid = useRef(0);
  const toast = useCallback((m: string, err?: boolean) => { const id = ++tid.current; setToasts((t) => [...t, { id, m, err }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500); }, []);
  const setTheme = (t: string) => { setThemeState(t); localStorage.setItem("atl:theme", t); };
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const reloadMeta = useCallback(() => { api("/meta").then(setMeta).catch(() => {}); }, []);
  useEffect(() => { api("/me").then((r) => setUser(r.user)).catch(() => setUser(null)); const h = () => setUser(null); window.addEventListener("atl:unauth", h); return () => window.removeEventListener("atl:unauth", h); }, []);
  useEffect(() => { if (user) { reloadMeta(); const t = setInterval(reloadMeta, 60000); return () => clearInterval(t); } }, [user]);
  useEffect(() => { if (meta?.branding?.primary) document.documentElement.style.setProperty("--brand", meta.branding.primary); }, [meta?.branding?.primary]);
  if (user === undefined) return <div className="content"><Loading /></div>;
  return (
    <AppCtx.Provider value={{ user, meta, reloadMeta, setUser, toast, theme, setTheme }}>
      {!user ? <Login onLogin={setUser} /> : !meta ? <div className="content"><Loading rows={8} /></div> : <BrowserRouter><FiltersProvider><Layout /></FiltersProvider></BrowserRouter>}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.err ? "err" : ""}`}>{t.m}</div>)}</div>
    </AppCtx.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
