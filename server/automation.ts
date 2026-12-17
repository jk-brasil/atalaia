/**
 * Orquestra as fontes automáticas sem custo: API do Google Ads (a cada N horas), caixa de relatórios de leilão
 * (a cada N minutos) e Centro de Transparência (a cada N dias). Cada execução fica registrada em job_runs.
 */
import { all, get, insert, update } from "./db.ts";
import { getSetting, nowIso, freeMode } from "./util.ts";
import { googleAdsConfigured, googleAdsMissing, syncGoogleAds, googleAdsSummary } from "./googleads.ts";
import { mailboxConfigured, mailboxMissing, pollMailbox } from "./mailbox.ts";
import { transparencyConfigured, transparencySweep } from "./transparency.ts";
import { serpapiQuota, refreshSerpapiAccount, freeMonitorPlan } from "./quota.ts";
import { raiseAlert } from "./notify.ts";

export type JobId = "google_ads" | "mailbox" | "transparency";
const running = new Set<string>();

export async function runJob(job: JobId, user?: any) {
  if (running.has(job)) throw new Error("Esta fonte já está em execução.");
  running.add(job);
  const id = insert("job_runs", { job, started_at: nowIso() });
  try {
    const detail = job === "google_ads" ? await syncGoogleAds() : job === "mailbox" ? await pollMailbox() : await transparencySweep();
    update("job_runs", id, { finished_at: nowIso(), ok: 1, detail: JSON.stringify({ ...((detail as any) || {}), by: user?.name || "agendador" }).slice(0, 8000) });
    return { ok: true, detail };
  } catch (e: any) {
    update("job_runs", id, { finished_at: nowIso(), ok: 0, detail: JSON.stringify({ error: e.message, by: user?.name || "agendador" }) });
    const fails = all<any>("SELECT ok FROM job_runs WHERE job=? ORDER BY id DESC LIMIT 3", [job]);
    if (fails.length === 3 && fails.every((f) => !f.ok)) raiseAlert({ type: "falha_integracao", severity: "alta", title: `Fonte automática com falhas repetidas: ${JOB_LABEL[job]}`, body: e.message, refType: "job", refId: job });
    throw e;
  } finally { running.delete(job); }
}

export const JOB_LABEL: Record<JobId, string> = { google_ads: "API do Google Ads (conta própria)", mailbox: "Relatório de leilão por e-mail", transparency: "Centro de Transparência de Anúncios" };
const lastRun = (job: string) => get<any>("SELECT * FROM job_runs WHERE job=? ORDER BY id DESC LIMIT 1", [job]);
const lastOk = (job: string) => get<any>("SELECT * FROM job_runs WHERE job=? AND ok=1 ORDER BY id DESC LIMIT 1", [job]);
const due = (job: string, everyMs: number) => { const l = lastRun(job); return !l || Date.now() - new Date(l.started_at).getTime() >= everyMs; };

/** Chamado pelo agendador (job horário). Executa apenas fontes configuradas e vencidas. */
export async function automationTick() {
  const a = getSetting("automation");
  if (process.env.SERPAPI_KEY) await refreshSerpapiAccount().catch(() => {});
  const jobs: [JobId, boolean, number][] = [
    ["google_ads", googleAdsConfigured(), (a.googleAds.syncEveryHours || 6) * 3600000],
    ["mailbox", mailboxConfigured(), (a.mailbox.everyMinutes || 60) * 60000 - 60000],
    ["transparency", transparencyConfigured(), (a.transparency.everyDays || 7) * 86400000],
  ];
  for (const [job, ok, every] of jobs) if (ok && due(job, every)) await runJob(job).catch(() => {});
}

export function automationStatus() {
  const a = getSetting("automation");
  const src = (job: JobId, configured: boolean, missing: string[], schedule: string, extra: any = {}) => {
    const l = lastRun(job), k = lastOk(job);
    return { id: job, label: JOB_LABEL[job], configured, missing, schedule, running: running.has(job),
      lastRun: l ? { at: l.started_at, finishedAt: l.finished_at, ok: !!l.ok, detail: JSON.parse(l.detail || "{}") } : null, lastOkAt: k?.started_at || null, ...extra };
  };
  const serpMonitors = all<any>("SELECT id, name, status, frequency_minutes, next_run_at FROM monitors WHERE provider='serpapi' AND status!='archived'");
  return {
    freeMode: freeMode(),
    sources: [
      src("google_ads", googleAdsConfigured(), googleAdsMissing(), `a cada ${a.googleAds.syncEveryHours} h (últimos ${a.googleAds.lookbackDays} dias; 1ª vez ${a.googleAds.backfillDays} dias)`,
        { provides: "Dados oficiais das campanhas próprias: parcela de impressões, IS perdida por classificação/orçamento, CPC, custos por dia, hora, dispositivo e cidade, termos de pesquisa. Alimenta o Financeiro automaticamente.", limits: "Não mostra anúncios nem lances de concorrentes. Requer token de desenvolvedor aprovado pelo Google (gratuito)." }),
      src("mailbox", mailboxConfigured(), mailboxMissing(), `a cada ${a.mailbox.everyMinutes} min`,
        { provides: "Relatório oficial 'Informações do leilão' agendado no Google Ads e enviado por e-mail: concorrentes que disputam os mesmos leilões, sobreposição, posição acima, parcela de impressões.", limits: "Sem palavra-chave nem localidade por concorrente; domínios exibidos como o Google os informa. Remetentes aceitos: " + (a.mailbox.senders || []).join(", ") }),
      src("transparency", transparencyConfigured(), transparencyConfigured() ? [] : ["SERPAPI_KEY"], `a cada ${a.transparency.everyDays} dias (até ${a.transparency.maxAdvertisers} anunciantes)`,
        { provides: "Criativos de texto veiculados no Brasil pelos concorrentes de maior risco (Centro de Transparência de Anúncios do Google), com evidência da resposta.", limits: "Não informa palavras-chave contratadas nem localidades; usa a reserva da cota gratuita do SerpApi." }),
    ],
    serp: { configured: !!process.env.SERPAPI_KEY, quota: serpapiQuota(), monitors: serpMonitors, plan: freeMonitorPlan() },
    googleAds: googleAdsSummary(),
    recentRuns: all<any>("SELECT * FROM job_runs ORDER BY id DESC LIMIT 15").map((r) => ({ ...r, detail: JSON.parse(r.detail || "{}") })),
  };
}
