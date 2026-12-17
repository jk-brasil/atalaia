import { useState } from "react";
import { Play, Plus, CheckCircle2, AlertTriangle, Clock } from "lucide-react";
import { api, useApi, useApp, pct, num, brl, dt, ago, canEdit } from "../lib";
import { Card, Table, Loading, ErrorBox, Note, Button, Badge, Stat, Empty } from "../ui";
import { TimeChart, VBars } from "../charts";

/** Fontes automáticas sem custo: coleta sem depender de pessoas, dentro das regras dos serviços. */
export default function Automation() {
  const { user, toast } = useApp();
  const { data, loading, error, reload } = useApi("/automation");
  const [busy, setBusy] = useState<string | null>(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Loading />;
  const runNow = async (id: string) => {
    setBusy(id);
    try { await api(`/automation/${id}/run`, { method: "POST" }); toast("Execução concluída."); }
    catch (e: any) { toast(e.message, true); }
    finally { setBusy(null); reload(); }
  };
  const createMonitor = async () => {
    setBusy("monitor");
    try {
      const r = await api("/automation/free-monitor", { method: "POST", body: { keywords: 4 } });
      toast(r.active ? "Monitor automático criado e ativo." : "Monitor criado como rascunho: configure SERPAPI_KEY para ativar.");
    } catch (e: any) { toast(e.message, true); }
    finally { setBusy(null); reload(); }
  };
  const q = data.serp.quota, plan = data.serp.plan, g = data.googleAds;
  const serpUsed = q.usedBy?.serp || 0, tcUsed = q.usedBy?.transparency || 0, serpBudget = q.monthly - q.reserve;
  return (
    <div className="stack lg">
      <Note>
        <b>Coleta automática, gratuita e dentro das regras.</b> A plataforma não acessa o Google diretamente com robôs próprios: isso viola os termos do Google e esbarra em CAPTCHA, o que as regras do projeto proíbem contornar.
        Os dados chegam sozinhos por três caminhos oficiais ou autorizados: a <b>API do Google Ads</b> da conta da marca, o <b>relatório de leilão agendado por e-mail</b> e o <b>SerpApi no plano gratuito</b>, com trava rígida na cota. Depois de configurados, nenhum deles depende de alguém para coletar.
      </Note>

      <div className="grid g3">
        {data.sources.map((s: any) => (
          <Card key={s.id} title={s.label}
            actions={s.configured ? <Badge tone={s.lastRun && !s.lastRun.ok ? "serious" : "good"}>{s.lastRun && !s.lastRun.ok ? <><AlertTriangle />com erro</> : <><CheckCircle2 />configurada</>}</Badge> : <Badge tone="warn">pendente</Badge>}>
            <div className="stack">
              <div className="row faint" style={{ fontSize: 12 }}><Clock size={13} />{s.schedule}</div>
              <div style={{ fontSize: 13 }}>{s.provides}</div>
              <div className="faint" style={{ fontSize: 12 }}>{s.limits}</div>
              {!s.configured && <div style={{ fontSize: 12 }}>Falta no <span className="mono">.env</span>: {s.missing.map((m: string) => <span key={m} className="mono badge" style={{ marginRight: 4 }}>{m}</span>)}</div>}
              {s.lastRun && <div style={{ fontSize: 12 }}>Última execução {ago(s.lastRun.at)}{s.lastRun.ok ? "" : <span style={{ color: "var(--serious)" }}> — {s.lastRun.detail?.error}</span>}</div>}
              {canEdit(user) && <div><Button size="sm" icon={<Play size={14} />} loading={busy === s.id} disabled={!s.configured || !!busy} onClick={() => runNow(s.id)}>Executar agora</Button></div>}
            </div>
          </Card>
        ))}
      </div>

      <div className="grid g2">
        <Card title="Cota gratuita do SerpApi" sub={`renova em ${dt(q.resetsAt)} · ${q.perHour}/hora no máximo`}
          actions={data.serp.configured ? <Badge tone="good">SERPAPI_KEY configurada</Badge> : <Badge tone="warn">SERPAPI_KEY pendente</Badge>}>
          <div className="stack">
            <Meter label="Monitoramento de SERP" used={serpUsed} total={serpBudget} />
            <Meter label="Reserva para o Centro de Transparência" used={tcUsed} total={q.reserve} color="var(--s7)" />
            <div style={{ fontSize: 12 }} className="faint">
              {num(q.remaining)} de {num(q.monthly)} buscas restantes neste mês · {num(q.hourUsed)} na última hora.
              {q.account ? ` Conta SerpApi: ${q.account.planName || "plano"} — ${num(q.account.planSearchesLeft)} restantes informadas pela API.` : q.accountError ? ` Saldo da conta não verificado (${q.accountError}).` : ""}
            </div>
            {data.freeMode
              ? <Note tone="good">Modo sem custo ativo: ao esgotar a cota, a coleta pausa e um alerta é emitido. Nada é cobrado.</Note>
              : <Note>Modo sem custo desativado: a cota não é imposta. Ative em Configurações → Plano sem custo para garantir que nada seja cobrado.</Note>}
          </div>
        </Card>
        <Card title="Monitor automático gratuito" sub="calculado para caber na cota mensal">
          <div className="stack">
            <div className="grid g3">
              <Stat label="Consultas/execução" value={num(plan.perRun)} foot={`${plan.keywords.length} palavras × ${plan.devices.length} dispositivos × 1 cidade`} kind="operacional" />
              <Stat label="Execuções por mês" value={num(plan.runsPerMonth)} foot={`${num(plan.perRun * plan.runsPerMonth)} de ${num(plan.budget)} buscas`} kind="operacional" />
              <Stat label="Intervalo" value={plan.frequencyMinutes ? `${num(plan.frequencyMinutes / 60, 1)} h` : "—"} foot="horários variam a cada execução" kind="operacional" />
            </div>
            <div style={{ fontSize: 12 }} className="faint">Palavras: {plan.keywords.map((k: any) => k.term).join(", ") || "—"}. {plan.note}</div>
            {data.serp.monitors.length > 0
              ? <Table id="serp-monitors" rows={data.serp.monitors} cols={[
                  { key: "name", label: "Monitor SerpApi" }, { key: "status", label: "Situação", render: (r) => <Badge tone={r.status === "active" ? "good" : ""}>{r.status === "active" ? "ativo" : r.status === "draft" ? "rascunho" : r.status}</Badge> },
                  { key: "next_run_at", label: "Próxima execução", render: (r) => r.next_run_at ? dt(r.next_run_at) : "—" },
                ]} />
              : canEdit(user) && <div><Button tone="primary" size="sm" icon={<Plus size={14} />} loading={busy === "monitor"} onClick={createMonitor}>Criar monitor automático gratuito</Button></div>}
          </div>
        </Card>
      </div>

      <Card title="Métricas oficiais da campanha de marca (API do Google Ads)" sub={g.hasData ? `${dt(g.from).slice(0, 10)} a ${dt(g.to).slice(0, 10)} · conta própria` : undefined}>
        {!g.hasData ? <Empty>Sem dados ainda. Configure as credenciais da API do Google Ads para sincronizar automaticamente.</Empty> : <div className="stack lg">
          {g.isDemo && <Note tone="warn">Dados de <b>demonstração (fictícios)</b>. Com as credenciais configuradas, esta área passa a mostrar os números reais da conta.</Note>}
          <div className="grid g4">
            <Stat label="Parcela de impressões" value={pct(g.totals.impressionShare)} foot="média ponderada por impressões" kind={g.isDemo ? undefined : "oficial"} />
            <Stat label="IS perdida por classificação" value={pct(g.totals.rankLost)} foot="leilões perdidos por Ad Rank (inclui concorrência)" kind={g.isDemo ? undefined : "oficial"} />
            <Stat label="CPC médio" value={brl(g.totals.cpc)} foot={`${num(g.totals.clicks)} cliques`} kind={g.isDemo ? undefined : "oficial"} />
            <Stat label="Investimento" value={brl(g.totals.cost, true)} foot={`${num(g.totals.impressions)} impressões`} kind={g.isDemo ? undefined : "oficial"} />
          </div>
          <div className="grid g2">
            <div><div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>Parcela de impressões × IS perdida por classificação, por dia</div>
              <TimeChart data={g.daily} keys={[{ key: "is_", name: "Parcela de impressões" }, { key: "rank_lost", name: "IS perdida por classificação" }]} fmt={(v: number) => pct(v, 0)} /></div>
            <div><div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>CPC médio por dia</div>
              <TimeChart data={g.daily} keys={[{ key: "cpc", name: "CPC médio" }]} fmt={(v: number) => brl(v)} /></div>
          </div>
          <div className="grid g2">
            <div><div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>CPC médio por hora do dia</div>
              <VBars data={g.hourly.map((h: any) => ({ ...h, h: `${h.hour}h` }))} x="h" y="cpc" name="CPC médio" fmt={(v: number) => brl(v)} /></div>
            <div><div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>Cidades com mais impressões (local de presença)</div>
              <Table id="gads-cities" rows={g.cities} maxHeight={220} cols={[
                { key: "city", label: "Cidade", render: (r) => `${r.city}${r.uf ? " – " + r.uf : ""}` },
                { key: "impressions", label: "Impressões", num: true, render: (r) => num(r.impressions) },
                { key: "cpc", label: "CPC", num: true, render: (r) => brl(r.clicks ? r.cost / r.clicks : null) },
              ]} /></div>
          </div>
        </div>}
      </Card>

      <Card flush title="Histórico de execuções">
        <Table id="job-runs" rows={data.recentRuns} empty="Nenhuma execução registrada." cols={[
          { key: "started_at", label: "Início", render: (r) => dt(r.started_at) },
          { key: "job", label: "Fonte", render: (r) => data.sources.find((s: any) => s.id === r.job)?.label || r.job },
          { key: "ok", label: "Resultado", render: (r) => r.finished_at ? (r.ok ? <Badge tone="good">ok</Badge> : <Badge tone="serious">erro</Badge>) : <Badge>em andamento</Badge> },
          { key: "detail", label: "Detalhe", render: (r) => <span style={{ fontSize: 12 }}>{r.detail?.error || summarize(r.job, r.detail)}</span> },
        ]} />
      </Card>
    </div>
  );
}

function summarize(job: string, d: any) {
  if (!d) return "";
  if (job === "google_ads") return `${d.from} a ${d.to}: ${num(d.daily)} linhas diárias, ${num(d.geo)} geográficas, ${num(d.terms)} termos`;
  if (job === "mailbox") return `${num(d.checked)} e-mails verificados, ${num(d.imported)} relatórios importados`;
  if (Array.isArray(d)) return `${d.filter((x) => !x.error).length} anunciantes consultados`;
  return "";
}

function Meter({ label, used, total, color = "var(--s1)" }: { label: string; used: number; total: number; color?: string }) {
  const ratio = total ? Math.min(1, used / total) : 0;
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}><span>{label}</span><span className="mono">{num(used)} / {num(total)}</span></div>
      <div className="bar-track" role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={used} aria-label={label}>
        <div className="bar-fill" style={{ width: `${ratio * 100}%`, background: ratio >= 1 ? "var(--serious)" : color }} />
      </div>
    </div>
  );
}
