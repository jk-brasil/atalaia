import fs from "node:fs";
import { all, get, update, J, tx, run } from "./db.ts";
import { nowIso, getSetting, localParts, audit, freeMode } from "./util.ts";
import { isPaidProvider } from "./providers/index.ts";
import { freeModeBlock, FREE_TIER_PROVIDERS } from "./quota.ts";
import { automationTick } from "./automation.ts";
import { pickLocations } from "./geo.ts";
import { enqueueRun, executeRun } from "./collector.ts";
import { cadenceTick } from "./cases.ts";
import { computeScores } from "./score.ts";
import { detectRelationships } from "./intel.ts";
import { raiseAlert, sendDigests } from "./notify.ts";
import { insights } from "./analytics.ts";
import { evidencePath } from "./evidence.ts";
import { runScheduledReports } from "./reports.ts";

const USD_BRL = Number(process.env.USD_BRL || 5.4);
let active = 0;
const timers: NodeJS.Timeout[] = [];
export const schedulerState = { startedAt: null as string | null, lastTick: null as string | null, lastHourly: null as string | null, lastCadence: null as string | null, processed: 0, errors: 0 };

export function spentBRL(sinceIso: string, monitorId?: number) {
  const r = get<any>(`SELECT COALESCE(SUM(cost),0) s FROM serp_runs WHERE started_at>=? ${monitorId ? "AND monitor_id=?" : ""}`, monitorId ? [sinceIso, monitorId] : [sinceIso]);
  return r.s * USD_BRL;
}

export function budgetCheck(monitor?: any) {
  const m = getSetting("monitoring");
  const month = nowIso().slice(0, 7) + "-01T00:00:00.000Z", day = nowIso().slice(0, 10) + "T00:00:00.000Z";
  const gm = spentBRL(month), gd = spentBRL(day);
  if (m.globalMonthlyBudget && gm >= m.globalMonthlyBudget) return { ok: false, reason: `Orçamento mensal global atingido (R$ ${gm.toFixed(2)})` };
  if (m.globalDailyBudget && gd >= m.globalDailyBudget) return { ok: false, reason: `Limite diário global atingido (R$ ${gd.toFixed(2)})` };
  if (monitor) {
    if (monitor.budget_monthly && spentBRL(month, monitor.id) >= monitor.budget_monthly) return { ok: false, reason: `Orçamento mensal do monitoramento "${monitor.name}" atingido` };
    if (monitor.budget_daily && spentBRL(day, monitor.id) >= monitor.budget_daily) return { ok: false, reason: `Limite diário do monitoramento "${monitor.name}" atingido` };
  }
  return { ok: true, monthBRL: gm, dayBRL: gd };
}

/** Expande monitoramentos vencidos em consultas individuais (palavra × localidade × dispositivo). */
export function scheduleDueMonitors(now = new Date()) {
  const monitors = all<any>("SELECT * FROM monitors WHERE status='active' AND provider!='assistida' AND (next_run_at IS NULL OR next_run_at<=?)", [now.toISOString()]);
  let enqueued = 0;
  for (const mon of monitors) {
    if (freeMode() && isPaidProvider(mon.provider) && !FREE_TIER_PROVIDERS.has(mon.provider)) continue; // modo sem custo: fornecedor pago nunca é acionado
    const lp = localParts(now.toISOString(), "America/Sao_Paulo");
    const days = J<number[]>(mon.days, []), hours = J<number[]>(mon.hours, []);
    const next = new Date(now.getTime() + mon.frequency_minutes * 60000).toISOString();
    if ((days.length && !days.includes(lp.weekday)) || (hours.length && !hours.includes(lp.hour))) { update("monitors", mon.id, { next_run_at: next }); continue; }
    const b = budgetCheck(mon);
    if (!b.ok) {
      raiseAlert({ type: "limite_orcamento", severity: "alta", title: "Coleta suspensa por limite de orçamento", body: b.reason, refType: "monitor", refId: mon.id });
      update("monitors", mon.id, { next_run_at: next });
      continue;
    }
    const intens = J<any[]>(mon.intensify, []).find((r) => (!r.hours?.length || r.hours.includes(lp.hour)) && (!r.weekdays?.length || r.weekdays.includes(lp.weekday)));
    const geo = J<any>(mon.geo, { mode: "capitals" });
    const { picked } = pickLocations(geo, mon.rotation_offset || 0, intens?.multiplier || 1);
    let extra: any[] = [];
    if (intens?.ufs?.length) extra = all<any>(`SELECT * FROM municipalities WHERE uf IN (${intens.ufs.map(() => "?").join(",")}) AND priority>=2`, intens.ufs);
    const locs = [...new Map([...picked, ...extra].map((m) => [m.ibge, m])).values()];
    const kws = all<any>(`SELECT * FROM keywords WHERE status='active' AND id IN (${J<number[]>(mon.keyword_ids, []).join(",") || 0})`);
    const devices = J<string[]>(mon.devices, ["desktop"]);
    const need = kws.length * locs.length * devices.length;
    const blocked = freeModeBlock(mon.provider, "serp", need);
    if (blocked) {
      raiseAlert({ type: "limite_orcamento", severity: "media", title: "Coleta automática pausada: cota gratuita", body: blocked, refType: "monitor", refId: mon.id, dedupe: `cota:${mon.id}:${nowIso().slice(0, 7)}:${need > 1 ? "m" : "h"}` });
      update("monitors", mon.id, { next_run_at: next });
      continue;
    }
    const slot = new Date(Math.floor(now.getTime() / (mon.frequency_minutes * 60000)) * mon.frequency_minutes * 60000).toISOString().slice(0, 16);
    tx(() => {
      for (const k of kws) for (const l of locs) for (const d of devices) {
        if (enqueueRun({ monitorId: mon.id, keywordId: k.id, term: k.term, brandId: k.brand_id, ibge: l.ibge, device: d as any, provider: mon.provider, slot, scheduledFor: now.toISOString() })) enqueued++;
      }
    });
    update("monitors", mon.id, { last_run_at: now.toISOString(), next_run_at: next, rotation_offset: (mon.rotation_offset || 0) + 1 });
  }
  return enqueued;
}

export async function processQueue(max = 50) {
  const cfg = getSetting("monitoring");
  const slots = Math.max(0, cfg.maxConcurrency - active);
  if (!slots) return 0;
  const rows = all<any>("SELECT id FROM serp_runs WHERE status='queued' AND provider!='assistida' AND scheduled_for<=? ORDER BY scheduled_for LIMIT ?", [nowIso(), Math.min(slots, max)]);
  await Promise.all(rows.map(async (r) => {
    active++;
    try { await executeRun(r.id); schedulerState.processed++; } catch { schedulerState.errors++; } finally { active--; }
  }));
  return rows.length;
}

function hourlyJobs() {
  schedulerState.lastHourly = nowIso();
  try { computeScores(); } catch (e) { console.error("score", e); }
  try { detectRelationships(); } catch {}
  try {
    const ins = insights({ includeDemo: false, to: nowIso() }, 7);
    for (const i of ins.items) {
      if (i.type === "crescimento" && i.severity === "alta") raiseAlert({ type: "aumento_incidencia", severity: "alta", title: "Aumento expressivo de incidência", body: i.text, refType: "advertiser", refId: i.advertiserId });
      if (i.type === "expansao") raiseAlert({ type: "expansao_territorial", severity: "media", title: "Expansão territorial", body: i.text, refType: "advertiser", refId: i.advertiserId });
    }
  } catch {}
  try { retentionSweep(); } catch {}
  runScheduledReports().catch(() => {});
  automationTick().catch((e) => console.error("automation", e));
}

/** Expurgo conforme política de retenção (exceto itens sob preservação legal). Metadados e hash permanecem para auditoria. */
export function retentionSweep() {
  const rows = all<any>("SELECT * FROM evidence WHERE retention_until < ? AND legal_hold=0 AND status != 'expurgada' LIMIT 500", [nowIso()]);
  for (const ev of rows) {
    try { const p = evidencePath(ev); fs.chmodSync(p, 0o644); fs.unlinkSync(p); } catch {}
    update("evidence", ev.id, { status: "expurgada", note: `Expurgada em ${nowIso()} pela política de retenção` });
  }
  if (rows.length) audit(null, "retencao.expurgo", "evidence", "", { count: rows.length });
  return rows.length;
}

export function startScheduler() {
  schedulerState.startedAt = nowIso();
  run("UPDATE serp_runs SET status='queued' WHERE status='running'"); // recuperação após reinício
  const tick = async () => {
    if (!getSetting("monitoring").schedulerEnabled) return;
    schedulerState.lastTick = nowIso();
    try { scheduleDueMonitors(); await processQueue(); } catch (e) { console.error("scheduler", e); }
  };
  timers.push(setInterval(tick, 15000));
  timers.push(setInterval(() => { schedulerState.lastCadence = nowIso(); try { cadenceTick(); } catch (e) { console.error("cadence", e); } sendDigests().catch(() => {}); }, 5 * 60000));
  timers.push(setInterval(hourlyJobs, 60 * 60000));
  setTimeout(() => { cadenceTick(); hourlyJobs(); }, 5000);
}
export function stopScheduler() { timers.forEach(clearInterval); }
