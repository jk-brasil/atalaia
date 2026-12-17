import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "atalaia.db");
export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, role TEXT NOT NULL,
  password_hash TEXT NOT NULL, active INTEGER DEFAULT 1, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS states (uf TEXT PRIMARY KEY, codigo INTEGER, name TEXT, region TEXT, lat REAL, lon REAL);
CREATE TABLE IF NOT EXISTS municipalities (
  ibge INTEGER PRIMARY KEY, name TEXT, uf TEXT, region TEXT, lat REAL, lon REAL, capital INTEGER, tz TEXT, priority INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_mun_uf ON municipalities(uf);

CREATE TABLE IF NOT EXISTS brands (id INTEGER PRIMARY KEY, company TEXT, name TEXT NOT NULL, own_domains TEXT DEFAULT '[]', aliases TEXT DEFAULT '[]', color TEXT);
CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, brand_id INTEGER REFERENCES brands(id), name TEXT NOT NULL, avg_ticket REAL, avg_arr REAL);
CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, brand_id INTEGER, budget_monthly REAL, notes TEXT);
CREATE TABLE IF NOT EXISTS keyword_groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL, brand_id INTEGER);
CREATE TABLE IF NOT EXISTS keywords (
  id INTEGER PRIMARY KEY, term TEXT NOT NULL, brand_id INTEGER, product_id INTEGER, group_id INTEGER,
  intent TEXT DEFAULT 'institucional', weight INTEGER DEFAULT 3, status TEXT DEFAULT 'active',
  origin TEXT DEFAULT 'manual', rationale TEXT, est_monthly_cost REAL,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), UNIQUE(term, brand_id));

CREATE TABLE IF NOT EXISTS monitors (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, brand_id INTEGER, project_id INTEGER, keyword_ids TEXT DEFAULT '[]',
  geo TEXT NOT NULL DEFAULT '{"mode":"capitals"}', devices TEXT DEFAULT '["desktop","mobile"]',
  frequency_minutes INTEGER DEFAULT 60, days TEXT DEFAULT '[0,1,2,3,4,5,6]', hours TEXT DEFAULT '[]',
  priority INTEGER DEFAULT 3, provider TEXT DEFAULT 'demo', status TEXT DEFAULT 'draft',
  budget_daily REAL, budget_monthly REAL, intensify TEXT DEFAULT '[]', capture_screenshot TEXT DEFAULT 'ads_only',
  rotation_offset INTEGER DEFAULT 0, last_run_at TEXT, next_run_at TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE TABLE IF NOT EXISTS serp_runs (
  id INTEGER PRIMARY KEY, monitor_id INTEGER, keyword_id INTEGER, term TEXT NOT NULL, brand_id INTEGER,
  ibge INTEGER, uf TEXT, region TEXT, device TEXT, requested_location TEXT, observed_location TEXT,
  provider TEXT, provider_request_id TEXT, egress_ip TEXT, status TEXT DEFAULT 'queued', attempts INTEGER DEFAULT 0,
  error TEXT, dedupe_key TEXT UNIQUE, scheduled_for TEXT, started_at TEXT, finished_at TEXT,
  local_hour INTEGER, local_weekday INTEGER, tz TEXT, cost REAL DEFAULT 0, ads_count INTEGER DEFAULT 0,
  competitor_count INTEGER DEFAULT 0, brand_present INTEGER DEFAULT 0, brand_position INTEGER,
  organic_brand_position INTEGER, capture_status TEXT, manual INTEGER DEFAULT 0, is_demo INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_runs_status ON serp_runs(status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_runs_time ON serp_runs(finished_at);

CREATE TABLE IF NOT EXISTS advertisers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, legal_name TEXT, cnpj TEXT, website TEXT, primary_domain TEXT UNIQUE,
  country TEXT, sector TEXT, products_services TEXT, category TEXT DEFAULT 'em_investigacao',
  notes TEXT, first_seen TEXT, last_seen TEXT, score REAL, score_level TEXT, score_breakdown TEXT, score_confidence REAL,
  score_updated_at TEXT, is_demo INTEGER DEFAULT 0, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS advertiser_domains (domain TEXT PRIMARY KEY, advertiser_id INTEGER REFERENCES advertisers(id), source TEXT, confidence REAL, validated INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS advertiser_facts (
  id INTEGER PRIMARY KEY, advertiser_id INTEGER REFERENCES advertisers(id), field TEXT, value TEXT, source TEXT,
  obtained_at TEXT, confidence REAL, validation TEXT DEFAULT 'pendente', edited_by INTEGER);
CREATE TABLE IF NOT EXISTS advertiser_contacts (
  id INTEGER PRIMARY KEY, advertiser_id INTEGER REFERENCES advertisers(id), name TEXT, role TEXT, area TEXT,
  email TEXT, phone TEXT, source TEXT, obtained_at TEXT, confidence REAL, validation TEXT DEFAULT 'pendente', invalid INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS relationships (
  id INTEGER PRIMARY KEY, from_type TEXT, from_id TEXT, to_type TEXT, to_id TEXT, kind TEXT, source TEXT,
  confidence REAL, status TEXT DEFAULT 'pendente', created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS score_history (id INTEGER PRIMARY KEY, advertiser_id INTEGER, at TEXT, score REAL, level TEXT, breakdown TEXT);

CREATE TABLE IF NOT EXISTS ads (
  id INTEGER PRIMARY KEY, run_id INTEGER REFERENCES serp_runs(id), advertiser_id INTEGER, domain TEXT, display_url TEXT,
  target_url TEXT, title TEXT, description TEXT, extensions TEXT, position INTEGER, block TEXT, is_own INTEGER DEFAULT 0,
  explicit_brand_use INTEGER DEFAULT 0, above_brand INTEGER DEFAULT 0, ad_hash TEXT, semantic TEXT,
  partner_status TEXT, partner_id INTEGER, observed_at TEXT, keyword_id INTEGER, term TEXT, brand_id INTEGER, product_id INTEGER,
  ibge INTEGER, uf TEXT, region TEXT, device TEXT, local_hour INTEGER, local_weekday INTEGER, is_demo INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_ads_obs ON ads(observed_at);
CREATE INDEX IF NOT EXISTS idx_ads_adv ON ads(advertiser_id, observed_at);
CREATE INDEX IF NOT EXISTS idx_ads_run ON ads(run_id);

CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE, run_id INTEGER, ad_id INTEGER, kind TEXT, path TEXT, mime TEXT, size INTEGER,
  sha256 TEXT, captured_at TEXT, tsa_token_path TEXT, tsa_status TEXT, chain_prev TEXT, chain_hash TEXT,
  status TEXT, synthetic INTEGER DEFAULT 0, note TEXT, retention_until TEXT, legal_hold INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS idx_ev_run ON evidence(run_id);

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, advertiser_id INTEGER, kind TEXT DEFAULT 'canal', domains TEXT DEFAULT '[]',
  products TEXT DEFAULT '[]', territories TEXT DEFAULT '[]', allowed_keywords TEXT DEFAULT '[]', restricted_keywords TEXT DEFAULT '[]',
  may_be_above_brand INTEGER DEFAULT 0, max_position INTEGER, valid_from TEXT, valid_to TEXT, documents TEXT DEFAULT '[]',
  exceptions TEXT, status TEXT DEFAULT 'ativo', created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS partner_history (id INTEGER PRIMARY KEY, partner_id INTEGER, user_id INTEGER, at TEXT, change TEXT);

CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY, advertiser_id INTEGER REFERENCES advertisers(id), status TEXT DEFAULT 'aberto',
  recurrence INTEGER DEFAULT 0, opened_at TEXT, closed_at TEXT, last_occurrence_at TEXT, agreement_id INTEGER,
  pause_reason TEXT, owner_id INTEGER, notes TEXT);
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY, kind TEXT, version INTEGER, name TEXT, subject TEXT, body TEXT, status TEXT DEFAULT 'rascunho',
  approved_by INTEGER, approved_at TEXT, created_by INTEGER, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS communications (
  id INTEGER PRIMARY KEY, case_id INTEGER REFERENCES cases(id), advertiser_id INTEGER, template_id INTEGER, kind TEXT, stage INTEGER,
  recipients TEXT DEFAULT '[]', cc TEXT DEFAULT '[]', subject TEXT, body TEXT, attachments TEXT DEFAULT '[]',
  content_hash TEXT, legal_hash TEXT, status TEXT DEFAULT 'pendente', due_at TEXT, approved_by INTEGER, approved_at TEXT,
  approved_hash TEXT, sent_at TEXT, delivery TEXT, error TEXT, revalidated_at TEXT, revalidation TEXT, assignee_role TEXT DEFAULT 'marketing',
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS case_events (id INTEGER PRIMARY KEY, case_id INTEGER, at TEXT, kind TEXT, user_id INTEGER, details TEXT);
CREATE TABLE IF NOT EXISTS agreements (
  id INTEGER PRIMARY KEY, advertiser_id INTEGER, case_id INTEGER, signed_at TEXT, responsible TEXT, keywords TEXT DEFAULT '[]',
  commitments TEXT, deadline TEXT, territories TEXT DEFAULT '[]', documents TEXT DEFAULT '[]', conditions TEXT,
  status TEXT DEFAULT 'ativo', negotiation_log TEXT DEFAULT '[]', created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, type TEXT, severity TEXT, title TEXT, body TEXT, ref_type TEXT, ref_id TEXT, dedupe_key TEXT UNIQUE,
  created_at TEXT, read_at TEXT, channels TEXT DEFAULT '{}');
CREATE TABLE IF NOT EXISTS notification_rules (
  id INTEGER PRIMARY KEY, trigger TEXT, channels TEXT DEFAULT '["app"]', recipients TEXT DEFAULT '[]', min_severity TEXT DEFAULT 'baixa',
  digest_minutes INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at TEXT, user_id INTEGER, user_name TEXT, action TEXT, entity TEXT, entity_id TEXT, details TEXT, prev_hash TEXT, hash TEXT);

CREATE TABLE IF NOT EXISTS media_metrics (
  id INTEGER PRIMARY KEY, source TEXT, date TEXT, keyword TEXT, product_id INTEGER, brand_id INTEGER, uf TEXT, device TEXT,
  impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, impression_share REAL, top_impression_share REAL,
  abs_top_impression_share REAL, leads REAL, mqls REAL, sqls REAL, opportunities REAL, revenue REAL, imported_at TEXT,
  UNIQUE(source, date, keyword, uf, device));
CREATE TABLE IF NOT EXISTS integrations (id TEXT PRIMARY KEY, kind TEXT, status TEXT, config TEXT DEFAULT '{}', last_sync TEXT, error TEXT);

CREATE TABLE IF NOT EXISTS ai_usage (id INTEGER PRIMARY KEY, at TEXT, feature TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, cached INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS ai_cache (key TEXT PRIMARY KEY, value TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS report_schedules (
  id INTEGER PRIMARY KEY, name TEXT, kind TEXT, format TEXT, frequency TEXT, recipients TEXT DEFAULT '[]', filters TEXT DEFAULT '{}',
  last_sent TEXT, next_at TEXT, enabled INTEGER DEFAULT 1);

-- Coleta assistida (modo sem custo): tokens pessoais da extensão
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT, token_hash TEXT UNIQUE NOT NULL, prefix TEXT, ibge INTEGER,
  scope TEXT DEFAULT 'capture', last_used_at TEXT, revoked_at TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
-- Auction Insights exportado da interface do Google Ads (dados oficiais da própria conta, sem custo)
CREATE TABLE IF NOT EXISTS auction_imports (
  id INTEGER PRIMARY KEY, user_id INTEGER, filename TEXT, sha256 TEXT, period_start TEXT, period_end TEXT, scope TEXT, rows INTEGER,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS auction_insights (
  id INTEGER PRIMARY KEY, import_id INTEGER, period_start TEXT, period_end TEXT, segment TEXT, domain TEXT, is_own INTEGER DEFAULT 0,
  advertiser_id INTEGER, impression_share REAL, overlap_rate REAL, position_above_rate REAL, top_of_page_rate REAL,
  abs_top_rate REAL, outranking_share REAL, below_threshold TEXT);
CREATE INDEX IF NOT EXISTS idx_ai_domain ON auction_insights(domain, period_end);
-- Automação sem custo
CREATE TABLE IF NOT EXISTS api_usage (id INTEGER PRIMARY KEY, provider TEXT, kind TEXT, at TEXT, ok INTEGER DEFAULT 1, ref TEXT);
CREATE INDEX IF NOT EXISTS idx_usage ON api_usage(provider, at);
CREATE TABLE IF NOT EXISTS job_runs (id INTEGER PRIMARY KEY, job TEXT, started_at TEXT, finished_at TEXT, ok INTEGER, detail TEXT);
CREATE INDEX IF NOT EXISTS idx_jobs ON job_runs(job, started_at);
CREATE TABLE IF NOT EXISTS gads_daily (date TEXT, campaign TEXT, device TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL,
  impression_share REAL, top_is REAL, abs_top_is REAL, rank_lost_is REAL, budget_lost_is REAL, is_demo INTEGER DEFAULT 0, synced_at TEXT, PRIMARY KEY(date, campaign, device));
CREATE TABLE IF NOT EXISTS gads_geo (date TEXT, geo_id TEXT, city TEXT, uf TEXT, ibge INTEGER, impressions INTEGER, clicks INTEGER, cost REAL,
  is_demo INTEGER DEFAULT 0, synced_at TEXT, PRIMARY KEY(date, geo_id));
CREATE TABLE IF NOT EXISTS gads_hourly (date TEXT, hour INTEGER, impressions INTEGER, clicks INTEGER, cost REAL, is_demo INTEGER DEFAULT 0, synced_at TEXT, PRIMARY KEY(date, hour));
CREATE TABLE IF NOT EXISTS gads_terms (date TEXT, term TEXT, impressions INTEGER, clicks INTEGER, cost REAL, is_demo INTEGER DEFAULT 0, synced_at TEXT, PRIMARY KEY(date, term));
CREATE TABLE IF NOT EXISTS geo_targets (geo_id TEXT PRIMARY KEY, name TEXT, canonical TEXT, ibge INTEGER, uf TEXT);
CREATE TABLE IF NOT EXISTS contact_lookups (id INTEGER PRIMARY KEY, advertiser_id INTEGER, user_id INTEGER, input TEXT, result TEXT, created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE IF NOT EXISTS mail_messages (message_id TEXT PRIMARY KEY, received_at TEXT, sender TEXT, subject TEXT, status TEXT, detail TEXT, processed_at TEXT);
CREATE TABLE IF NOT EXISTS transparency_creatives (
  id INTEGER PRIMARY KEY, advertiser_id INTEGER, query TEXT, creative_id TEXT, tc_advertiser_id TEXT, tc_advertiser TEXT, format TEXT, target_domain TEXT,
  first_shown TEXT, last_shown TEXT, days_shown INTEGER, details_link TEXT, image TEXT, fetched_at TEXT, evidence_id INTEGER, is_demo INTEGER DEFAULT 0,
  UNIQUE(advertiser_id, creative_id));
`;
db.exec(SCHEMA);
for (const [t, c] of [["serp_runs", "collector_user_id INTEGER"], ["serp_runs", "source TEXT"], ["serp_runs", "review_status TEXT"]]) {
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); } catch { /* coluna já existe */ }
}

type P = Record<string, any> | any[] | undefined;
function bind(params: P): any[] {
  if (params === undefined) return [];
  if (Array.isArray(params)) return params.map(norm);
  const o: Record<string, any> = {};
  for (const [k, v] of Object.entries(params)) o[k] = norm(v);
  return [o];
}
function norm(v: any) {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v !== null && typeof v === "object" && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v;
}

const cache = new Map<string, any>();
function stmt(sql: string) {
  let s = cache.get(sql);
  if (!s) { s = db.prepare(sql); cache.set(sql, s); }
  return s;
}
export const all = <T = any>(sql: string, params?: P): T[] => stmt(sql).all(...bind(params)) as T[];
export const get = <T = any>(sql: string, params?: P): T | undefined => stmt(sql).get(...bind(params)) as T | undefined;
export const run = (sql: string, params?: P) => {
  const r = stmt(sql).run(...bind(params));
  return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
};
export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
export const J = <T = any>(s: any, fallback: T = null as any): T => {
  if (s === null || s === undefined || s === "") return fallback;
  if (typeof s !== "string") return s;
  try { return JSON.parse(s); } catch { return fallback; }
};

let nowProvider = () => new Date().toISOString();
/** Permite que o relógio da aplicação (inclusive o simulado) defina created_at. */
export function setNowProvider(fn: () => string) { nowProvider = fn; }
const createdAtCache = new Map<string, boolean>();
function hasCreatedAt(table: string) {
  if (!createdAtCache.has(table)) createdAtCache.set(table, all<any>(`PRAGMA table_info(${table})`).some((c) => c.name === "created_at"));
  return createdAtCache.get(table)!;
}
export function insert(table: string, row: Record<string, any>) {
  if (row.created_at === undefined && hasCreatedAt(table)) row = { ...row, created_at: nowProvider() };
  const keys = Object.keys(row).filter((k) => row[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((k) => "@" + k).join(",")})`;
  const o: Record<string, any> = {};
  for (const k of keys) o[k] = row[k];
  return run(sql, o).id;
}
export function update(table: string, id: any, row: Record<string, any>, idCol = "id") {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined && k !== idCol);
  if (!keys.length) return 0;
  const o: Record<string, any> = { __id: id };
  for (const k of keys) o[k] = row[k];
  return run(`UPDATE ${table} SET ${keys.map((k) => `${k}=@${k}`).join(",")} WHERE ${idCol}=@__id`, o).changes;
}
