import { useState } from "react";
import { ShieldCheck, Activity } from "lucide-react";
import { api, useApi, useApp, dt, num, pct, useDebounced, brl } from "../lib";
import { Card, Badge, Table, Tabs, Button, Note, Stat, Loading } from "../ui";
import { VBars } from "../charts";

export default function Audit() {
  const [tab, setTab] = useState("saude");
  return (
    <>
      <div className="page-head"><div><h1>Auditoria e saúde operacional</h1><p>Trilha de auditoria encadeada por hash (à prova de adulteração), saúde da coleta, fila, fornecedores, orçamento, uso de IA e integridade das evidências.</p></div></div>
      <Tabs value={tab} onChange={setTab} tabs={[["saude", "Saúde operacional"], ["auditoria", "Trilha de auditoria"]]} />
      <div style={{ marginTop: 14 }}>{tab === "saude" ? <Health /> : <AuditLog />}</div>
    </>
  );
}

function Health() {
  const { user, toast } = useApp();
  const { data: h, loading, reload } = useApi("/health");
  if (loading && !h) return <Loading rows={8} />;
  const q = Object.fromEntries((h.queue || []).map((x: any) => [x.status, x.n]));
  return (
    <div className="stack lg">
      <div className="grid g6">
        <Stat label="Agendador" value={h.scheduler.startedAt ? <Badge tone="good">ativo</Badge> : <Badge tone="warn">parado</Badge>} foot={`último ciclo ${dt(h.scheduler.lastTick)}`} />
        <Stat label="Na fila" value={num(q.queued || 0)} foot={`${q.running || 0} em execução`} />
        <Stat label="Orçamento" value={h.budget.ok ? <Badge tone="good">dentro do limite</Badge> : <Badge tone="crit">suspenso</Badge>} foot={h.budget.ok ? `hoje ${brl(h.budget.dayBRL)} · mês ${brl(h.budget.monthBRL)}` : h.budget.reason} />
        <Stat label="Evidências" value={num(h.evidence.n)} foot={`${num((h.evidence.bytes || 0) / 1048576, 1)} MB · ${h.evidence.held || 0} sob preservação`} />
        <Stat label="Consultas armazenadas" value={num(h.db.runs)} foot={`${num(h.db.ads)} anúncios`} />
        <Stat label="E-mail" value={<Badge tone={h.delivery === "smtp" ? "good" : "warn"}>{h.delivery}</Badge>} foot={h.delivery === "smtp" ? "envio real" : "caixa de saída local (simulado)"} />
      </div>
      <div className="grid g2">
        <Card title="Fornecedores — últimas 24 h" flush><Table rows={(h.providers || []).map((p: any) => ({ ...p, id: p.provider }))} empty="Nenhuma consulta nas últimas 24 h." cols={[
          { key: "provider", label: "Fornecedor" }, { key: "total", label: "Consultas", num: true }, { key: "rate", label: "Sucesso", num: true, render: (p: any) => pct(p.done / Math.max(1, p.total)) },
          { key: "failed", label: "Falhas", num: true }, { key: "incomplete", label: "Capturas incompletas", num: true }, { key: "avg_s", label: "Tempo médio", num: true, render: (p: any) => p.avg_s ? `${num(p.avg_s, 1)} s` : "—" }, { key: "cost", label: "Custo (US$)", num: true, render: (p: any) => num(p.cost || 0, 2) },
        ]} /></Card>
        <Card title="Consultas por hora (24 h)"><VBars data={(h.hourly || []).map((x: any) => ({ h: x.h.slice(11, 13) + "h", n: x.n }))} x="h" y="n" name="Consultas" /></Card>
      </div>
      <div className="grid g2">
        <Card title="Erros recentes" flush><Table rows={h.recentErrors} empty="Nenhum erro recente." cols={[{ key: "finished_at", label: "Quando", render: (r: any) => dt(r.finished_at) }, { key: "provider", label: "Fornecedor" }, { key: "term", label: "Termo" }, { key: "uf", label: "UF" }, { key: "error", label: "Erro", className: "wrap" }]} /></Card>
        <Card title="Uso de IA no mês" flush>
          <div style={{ padding: 12 }} className="faint">Modelo {h.ai.model} · gasto US$ {num(h.ai.monthSpendUsd, 2)} de {h.ai.monthlyBudgetUsd} · {h.ai.available ? "disponível" : "indisponível (sem chave, desativada ou orçamento atingido)"}</div>
          <Table rows={(h.aiUsage || []).map((x: any) => ({ ...x, id: x.feature }))} empty="Sem uso de IA." cols={[{ key: "feature", label: "Recurso" }, { key: "calls", label: "Chamadas", num: true }, { key: "input", label: "Tokens entrada", num: true, render: (r: any) => num(r.input) }, { key: "output", label: "Tokens saída", num: true, render: (r: any) => num(r.output) }, { key: "cost", label: "US$", num: true, render: (r: any) => num(r.cost, 3) }]} />
        </Card>
      </div>
      {user.role === "admin" && <div className="row"><Button icon={<Activity size={16} />} onClick={async () => { const r = await api("/scheduler/tick", { body: {} }); toast(`${r.enqueued} consulta(s) agendada(s), ${r.processed} processada(s)`); reload(); }}>Executar ciclo do agendador agora</Button></div>}
    </div>
  );
}

function AuditLog() {
  const { user } = useApp();
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const { data, loading } = useApi<any[]>(`/audit${dq ? `?q=${encodeURIComponent(dq)}` : ""}`, [dq]);
  const [ver, setVer] = useState<any>(null);
  return (
    <div className="stack lg">
      {ver && <Note tone={ver.ok ? "good" : "crit"}>{ver.ok ? `Cadeia de auditoria íntegra: ${num(ver.total)} registros verificados.` : `Cadeia rompida no registro #${ver.brokenAt}. Possível adulteração.`}</Note>}
      <Card flush title={<input className="input sm" placeholder="Filtrar por ação, entidade ou usuário" style={{ width: 300 }} value={q} onChange={(e) => setQ(e.target.value)} />}
        actions={user.role === "admin" && <Button size="sm" icon={<ShieldCheck size={14} />} onClick={async () => setVer(await api("/audit/verify"))}>Verificar cadeia</Button>}>
        {loading && !data ? <Loading /> : <Table id="audit" rows={data || []} maxHeight={700} cols={[
          { key: "id", label: "#", num: true }, { key: "at", label: "Quando", render: (r) => dt(r.at) }, { key: "user_name", label: "Usuário", render: (r) => r.user_name || "sistema" },
          { key: "action", label: "Ação", render: (r) => <span className="mono" style={{ fontSize: 12 }}>{r.action}</span> }, { key: "entity", label: "Entidade", render: (r) => `${r.entity || ""} ${r.entity_id || ""}` },
          { key: "details", label: "Detalhes", className: "wrap", render: (r) => <span className="faint mono" style={{ fontSize: 11 }}>{(r.details || "").slice(0, 220)}</span> },
          { key: "hash", label: "Hash", hidden: true, render: (r) => <span className="mono" style={{ fontSize: 11 }}>{(r.hash || "").slice(0, 16)}</span> },
        ]} />}
      </Card>
    </div>
  );
}
