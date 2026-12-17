import crypto from "node:crypto";
import { all, get, run, insert, setNowProvider } from "./db.ts";

/** Relógio substituível (usado pela simulação de demonstração e por testes). */
export const clock = { fixed: null as Date | null };
export const now = () => (clock.fixed ? new Date(clock.fixed) : new Date());
export const nowIso = () => now().toISOString();
setNowProvider(nowIso);
export const sha256 = (data: string | Buffer) => crypto.createHash("sha256").update(data).digest("hex");
export const uid = (prefix = "") => prefix + crypto.randomBytes(6).toString("hex").toUpperCase();
export const addDays = (iso: string | Date, days: number) => new Date(new Date(iso).getTime() + days * 86400000).toISOString();
export const daysAgo = (d: number) => addDays(now(), -d);
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function localParts(iso: string, tz = "America/Sao_Paulo") {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23", weekday: "short" });
  const parts = Object.fromEntries(f.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { hour: Number(parts.hour) % 24, weekday: wd };
}
export const fmtBRL = (v: number) => (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const fmtDateBR = (iso: string, tz = "America/Sao_Paulo") =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: tz, dateStyle: "short", timeStyle: "short" }) : "—";

export function normalizeDomain(input?: string | null): string | null {
  if (!input) return null;
  let s = String(input).trim().toLowerCase();
  s = s.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#\s›>]/)[0];
  s = s.replace(/:\d+$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
export function rootDomain(d: string) {
  const parts = d.split(".");
  const sld2 = ["com.br", "net.br", "org.br", "gov.br", "ind.br", "co.uk", "com.ar"];
  const last2 = parts.slice(-2).join(".");
  if (sld2.includes(last2)) return parts.slice(-3).join(".");
  return last2;
}
export function stripAccents(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function toCsv(rows: any[], columns?: { key: string; label: string }[]) {
  if (!rows.length && !columns) return "";
  const cols = columns || Object.keys(rows[0] || {}).map((k) => ({ key: k, label: k }));
  const esc = (v: any) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + [cols.map((c) => esc(c.label)).join(";"), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(";"))].join("\r\n");
}
export function parseCsv(text: string): Record<string, string>[] {
  text = text.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/)[0] || "";
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows: string[][] = [];
  let cur: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === sep) { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      cur.push(field); field = "";
      if (cur.some((x) => x !== "")) rows.push(cur);
      cur = [];
    } else field += c;
  }
  cur.push(field);
  if (cur.some((x) => x !== "")) rows.push(cur);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => stripAccents(h.trim()).replace(/\s+/g, "_"));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

// ---------- Settings ----------
export const DEFAULT_SETTINGS: Record<string, any> = {
  branding: { productName: "Atalaia", company: "Senior Sistemas", primary: "#2F5BEA", logoText: "A", reportFooter: "Documento gerado pela plataforma Atalaia — uso interno e confidencial." },
  score: {
    windowDays: 30,
    weights: { financial: 25, frequency: 15, above_brand: 15, explicit_brand: 15, intent: 10, recurrence: 10, geographic: 5, confusion: 5 },
    levels: [
      { min: 80, label: "Crítico" }, { min: 60, label: "Alto" }, { min: 40, label: "Moderado" }, { min: 20, label: "Baixo" }, { min: 0, label: "Residual" },
    ],
    frequencyCap: 0.25, geoCapUfs: 10,
  },
  finance: {
    platformMonthlyCost: 15000,
    leadRate: 0.06, mqlRate: 0.45, sqlRate: 0.35, oppRate: 0.5, winRate: 0.22,
    avgTicket: 180000, avgArr: 96000,
    fallbackCpcUpliftPerCompetitor: 0.07, fallbackCtrLossPerCompetitorAbove: 0.06,
    scenarioFactors: { conservador: 0.5, provavel: 1, otimista: 1.5 },
    defaultCpc: 6.5, minDaysPerGroup: 5,
  },
  cadence: {
    reminderDays: 3, notificationDays: 7, revalidationHours: 72,
    regularizationDays: 5, regularizationMinRuns: 20, recurrenceMinScore: 20, autoOpenMinScore: 0,
  },
  monitoring: { maxConcurrency: 4, maxAttempts: 3, retryBackoffMinutes: 10, schedulerEnabled: true, globalMonthlyBudget: 20000, globalDailyBudget: 1000, screenshotPolicy: "ads_only" },
  retention: { evidenceDays: 1825, rawDays: 365 },
  ai: { enabled: true, model: "claude-opus-5-5", monthlyBudgetUsd: 200, semanticWithAi: false },
  providers: {
    demo: { costPer1k: 0 },
    assistida: { costPer1k: 0 },
    dataforseo: { costPer1k: 2.0, screenshotCostPer1k: 4.0, mode: "live" },
    serpapi: { costPer1k: 9.17 },
    brightdata: { costPer1k: 1.5 },
  },
  storage: { costPerGbMonth: 0.15, avgRawKb: 45, avgScreenshotKb: 350, processingPer1k: 0.05 },
  // Modo sem integrações pagas: bloqueia fornecedores SERP pagos, IA por API e WhatsApp (cobrado por mensagem pela Meta).
  plan: { freeMode: false },
  // Fontes automáticas sem custo (sem depender de pessoas)
  automation: {
    googleAds: { campaignFilter: "", syncEveryHours: 6, lookbackDays: 3, backfillDays: 30 },
    mailbox: { everyMinutes: 60, senders: ["ads-noreply@google.com"], folder: "INBOX" },
    transparency: { everyDays: 7, maxAdvertisers: 8, region: "2076" },
    freeQuota: { serpapi: 250, reservePct: 15, perHour: 50 },
  },
  assisted: { secondsPerCapture: 45, defaultCapturesPerDay: 20, workdaysPerMonth: 21 },
  delivery: { authorizedRecipientDomains: [] as string[] },
};

export const freeMode = () => !!getSetting("plan")?.freeMode;
export function getSetting<T = any>(key: string): T {
  const row = get<any>("SELECT value FROM settings WHERE key=?", [key]);
  const def = DEFAULT_SETTINGS[key];
  if (!row) return def;
  const v = JSON.parse(row.value);
  return def && typeof def === "object" && !Array.isArray(def) ? deepMerge(def, v) : v;
}
export function setSetting(key: string, value: any) {
  run("INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at", [key, JSON.stringify(value), nowIso()]);
}
export function deepMerge(a: any, b: any): any {
  if (typeof a !== "object" || a === null || Array.isArray(a) || typeof b !== "object" || b === null || Array.isArray(b)) return b ?? a;
  const o = { ...a };
  for (const k of Object.keys(b)) o[k] = deepMerge(a[k], b[k]);
  return o;
}
export function allSettings() {
  const o: Record<string, any> = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) o[k] = getSetting(k);
  return o;
}

// ---------- Audit (hash-chained) ----------
export function audit(user: { id?: number; name?: string } | null, action: string, entity: string, entityId: any, details: any = {}) {
  const prev = get<any>("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1");
  const at = nowIso();
  const payload = JSON.stringify({ at, user: user?.id ?? null, action, entity, entityId: String(entityId ?? ""), details });
  const hash = sha256((prev?.hash || "GENESIS") + payload);
  insert("audit_log", { at, user_id: user?.id ?? null, user_name: user?.name ?? "sistema", action, entity, entity_id: String(entityId ?? ""), details: JSON.stringify(details), prev_hash: prev?.hash || "GENESIS", hash });
}
export function verifyAuditChain() {
  const rows = all<any>("SELECT * FROM audit_log ORDER BY id");
  let prev = "GENESIS";
  for (const r of rows) {
    const payload = JSON.stringify({ at: r.at, user: r.user_id ?? null, action: r.action, entity: r.entity, entityId: r.entity_id, details: JSON.parse(r.details || "{}") });
    const h = sha256(prev + payload);
    if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.id, total: rows.length };
    prev = r.hash;
  }
  return { ok: true, total: rows.length };
}
