import { all, get, update, insert, J } from "./db.ts";
import { getSetting, nowIso, now, daysAgo, clamp, round } from "./util.ts";
import { OCC, type Filters } from "./analytics.ts";
import { allocate } from "./finance.ts";
import { raiseAlert } from "./notify.ts";

export const CRITERIA: Record<string, string> = {
  financial: "Impacto financeiro estimado", frequency: "Frequência de aparição", above_brand: "Posição acima da marca", explicit_brand: "Uso explícito da marca",
  intent: "Intenção comercial do termo", recurrence: "Reincidência", geographic: "Abrangência geográfica", confusion: "Potencial de confusão",
};

export function levelFor(score: number) {
  const levels = getSetting("score").levels as { min: number; label: string }[];
  return [...levels].sort((a, b) => b.min - a.min).find((l) => score >= l.min)?.label || "Residual";
}

/** Brand Impact Score (0–100).
 * Normalização: cada critério é convertido para 0..1 (taxas brutas ou limitadas por teto configurável; financeiro em escala log relativa ao maior anunciante).
 * Dados ausentes: o peso do critério indisponível é redistribuído proporcionalmente e a confiança é reduzida.
 * Dupla contagem: frequência conta consultas distintas (vários anúncios do mesmo anunciante na mesma SERP contam uma vez);
 * impacto financeiro usa alocação com soma 100% entre anunciantes. */
export function computeScores(opts: { windowDays?: number; advertiserId?: number; record?: boolean } = {}) {
  const cfg = getSetting("score");
  const days = opts.windowDays || cfg.windowDays;
  const from = daysAgo(days);
  const f: Filters = { from, to: nowIso(), includeDemo: true };
  const runsTotal = get<any>("SELECT COUNT(*) n FROM serp_runs WHERE status='done' AND finished_at>=?", [from]).n;
  const alloc = new Map(allocate(f, "advertiser").map((a) => [a.key, a]));
  const maxImpact = Math.max(0, ...[...alloc.values()].map((a) => a.extraSpend + a.revenueAtRisk * 0.1));
  const hasFinancial = maxImpact > 0;
  const stats = all<any>(`SELECT a.advertiser_id id, COUNT(DISTINCT a.run_id) runs, COUNT(*) n, AVG(a.above_brand) above, AVG(a.explicit_brand_use) explicit,
      COUNT(DISTINCT a.uf) ufs, AVG(COALESCE(k.weight,3)) w, GROUP_CONCAT(a.semantic, '§') sem
    FROM ads a LEFT JOIN keywords k ON k.id=a.keyword_id WHERE a.observed_at>=? AND ${OCC} ${opts.advertiserId ? "AND a.advertiser_id=?" : ""} GROUP BY a.advertiser_id`,
    opts.advertiserId ? [from, opts.advertiserId] : [from]);
  const weights = cfg.weights as Record<string, number>;
  const results: any[] = [];
  for (const s of stats) {
    const adv = get<any>("SELECT * FROM advertisers WHERE id=?", [s.id]);
    if (!adv) continue;
    const priorCases = get<any>("SELECT COUNT(*) n FROM cases WHERE advertiser_id=? AND (recurrence=1 OR status IN ('resolvido','arquivado'))", [s.id]).n;
    const breach = get<any>("SELECT COUNT(*) n FROM agreements WHERE advertiser_id=? AND status='possivel_descumprimento'", [s.id]).n;
    const sems = String(s.sem || "").split("§").map((x) => J<any>(x, null)).filter(Boolean);
    const confusion = sems.length ? Math.max(...sems.map((x) => x.confusion || 0)) * 0.6 + (sems.reduce((a, x) => a + (x.confusion || 0), 0) / sems.length) * 0.4 : null;
    const a = alloc.get(s.id);
    const impact = a ? a.extraSpend + a.revenueAtRisk * 0.1 : 0;
    const values: Record<string, number | null> = {
      financial: hasFinancial ? clamp(Math.log1p(impact) / Math.log1p(maxImpact)) : null,
      frequency: runsTotal ? clamp(s.runs / runsTotal / cfg.frequencyCap) : null,
      above_brand: clamp(s.above ?? 0), explicit_brand: clamp(s.explicit ?? 0),
      intent: clamp(((s.w ?? 3) - 1) / 4), recurrence: breach ? 1 : priorCases >= 2 ? 1 : priorCases === 1 ? 0.5 : 0,
      geographic: clamp(s.ufs / cfg.geoCapUfs), confusion: confusion === null ? null : clamp(confusion),
    };
    const available = Object.keys(weights).filter((k) => values[k] !== null);
    const wSum = available.reduce((acc, k) => acc + weights[k], 0) || 1;
    const breakdown = Object.keys(weights).map((k) => {
      const effW = values[k] === null ? 0 : weights[k] / wSum;
      return { key: k, label: CRITERIA[k], weight: weights[k], effectiveWeight: round(effW * 100, 1), value: values[k] === null ? null : round(values[k]!, 3), points: values[k] === null ? 0 : round(values[k]! * effW * 100, 1) };
    });
    const score = round(breakdown.reduce((acc, b) => acc + b.points, 0), 1);
    const missingW = Object.keys(weights).filter((k) => values[k] === null).reduce((acc, k) => acc + weights[k], 0) / Object.values(weights).reduce((x, y) => x + y, 0);
    const sampleConf = clamp(s.runs / 30);
    const confidence = round(clamp((1 - missingW) * 0.6 + sampleConf * 0.4), 2);
    const level = levelFor(score);
    const top = [...breakdown].sort((x, y) => y.points - x.points).slice(0, 3).filter((b) => b.points > 0);
    const justification = `${level} (${score}). Principais fatores: ${top.map((b) => `${b.label.toLowerCase()} (${b.points} pts)`).join(", ") || "nenhum relevante"}.` + (missingW ? ` Critérios sem dados tiveram peso redistribuído.` : "");
    const prevLevel = adv.score_level;
    update("advertisers", s.id, { score, score_level: level, score_breakdown: JSON.stringify({ breakdown, justification, windowDays: days, runs: s.runs, occurrences: s.n, missingWeight: round(missingW, 2) }), score_confidence: confidence, score_updated_at: nowIso() });
    if (opts.record !== false) {
      const last = get<any>("SELECT at FROM score_history WHERE advertiser_id=? ORDER BY at DESC LIMIT 1", [s.id]);
      if (!last || now().getTime() - new Date(last.at).getTime() > 6 * 3600000) insert("score_history", { advertiser_id: s.id, at: nowIso(), score, level, breakdown: JSON.stringify(breakdown.map((b) => ({ k: b.key, p: b.points }))) });
    }
    if (score >= 80 && prevLevel !== level && !adv.is_demo) raiseAlert({ type: "anunciante_critico", severity: "critica", title: `Anunciante crítico: ${adv.name}`, body: justification, refType: "advertiser", refId: s.id });
    results.push({ id: s.id, score, level, confidence });
  }
  return { computed: results.length, windowDays: days };
}

export function recommendations(advertiser: any) {
  const bd = J<any>(advertiser.score_breakdown, {});
  const recs: string[] = [];
  const val = (k: string) => bd.breakdown?.find((b: any) => b.key === k)?.value ?? 0;
  if (advertiser.category === "possivel_representacao_indevida" || val("confusion") >= 0.8) recs.push("Priorizar avaliação jurídica: indícios de apresentação como site oficial. Considerar denúncia de marca no Google Ads (formulário de trademark).");
  if (["canal_autorizado", "parceiro_comercial"].includes(advertiser.category)) recs.push("Revisar regras do parceiro e comunicar o gestor do canal antes de qualquer notificação formal.");
  else if (advertiser.score >= 60) recs.push("Iniciar/acelerar a cadência de comunicação (amigável → lembrete → extrajudicial).");
  if (val("above_brand") > 0.5) recs.push("Avaliar reforço defensivo de lances nos termos com maior pressão, mediante autorização específica.");
  if (val("recurrence") >= 0.5) recs.push("Reincidente: anexar histórico e acordos à próxima comunicação.");
  if (!recs.length) recs.push("Manter em monitoramento; sem ação imediata recomendada.");
  return recs;
}
