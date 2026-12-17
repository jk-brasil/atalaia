import { useEffect, useState } from "react";
import { Save, Plus, CheckCircle2, XCircle } from "lucide-react";
import { api, useApi, useApp, dt, brl } from "../lib";
import { Card, Button, Table, Tabs, Field, Note, Badge, Loading, Modal, Seg } from "../ui";

export default function Settings() {
  const { user } = useApp();
  const [tab, setTab] = useState("marca");
  const { data, reload } = useApi("/settings");
  const admin = user.role === "admin";
  return (
    <>
      <div className="page-head"><div><h1>Configurações e integrações</h1><p>Marcas e produtos, pesos do Brand Impact Score, premissas financeiras, cadência de comunicação, orçamento e limites, fornecedores, IA, retenção, identidade visual, usuários e integrações. Alterações são auditadas.</p></div></div>
      {!admin && <Note>Somente administradores podem alterar configurações. Você está em modo de leitura.</Note>}
      <Tabs value={tab} onChange={setTab} tabs={[["marca", "Marcas e produtos"], ["plano", "Plano sem custo"], ["score", "Score"], ["financeiro", "Premissas financeiras"], ["cadencia", "Cadência"], ["operacao", "Orçamento e coleta"], ["integracoes", "Integrações"], ["ia", "IA"], ["visual", "Identidade visual"], ["usuarios", "Usuários"], ["conta", "Minha conta"]]} />
      <div style={{ marginTop: 14 }}>
        {!data ? <Loading /> : <>
          {tab === "marca" && <Brands admin={admin} />}
          {tab === "score" && <SettingForm k="score" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="stack lg">
            <Note>Pesos são normalizados pela soma; critérios sem dados têm o peso redistribuído. Recalcular é automático ao salvar.</Note>
            <div className="grid g4">{Object.entries(v.weights).map(([k, w]: any) => <Field key={k} label={labelCrit(k)}><input className="input" type="number" min={0} value={w} onChange={(e) => set({ ...v, weights: { ...v.weights, [k]: Number(e.target.value) } })} /></Field>)}</div>
            <div className="row"><b>Soma: {String(Object.values(v.weights as Record<string, number>).reduce((a, b) => a + Number(b), 0))}</b></div>
            <div className="grid g4">
              <Field label="Janela (dias)"><input className="input" type="number" value={v.windowDays} onChange={(e) => set({ ...v, windowDays: Number(e.target.value) })} /></Field>
              <Field label="Teto de frequência (incidência = 100%)"><input className="input" type="number" step="0.05" value={v.frequencyCap} onChange={(e) => set({ ...v, frequencyCap: Number(e.target.value) })} /></Field>
              <Field label="UFs para abrangência máxima"><input className="input" type="number" value={v.geoCapUfs} onChange={(e) => set({ ...v, geoCapUfs: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Faixas de classificação"><div className="row">{v.levels.map((l: any, i: number) => <span key={l.label} className="row"><b>{l.label}</b> ≥ <input className="input sm" type="number" style={{ width: 64 }} value={l.min} onChange={(e) => { const levels = [...v.levels]; levels[i] = { ...l, min: Number(e.target.value) }; set({ ...v, levels }); }} /></span>)}</div></Field>
          </div>} />}
          {tab === "financeiro" && <SettingForm k="finance" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="stack lg">
            <div className="grid g4">
              {([["leadRate", "Taxa clique → lead"], ["mqlRate", "Lead → MQL"], ["sqlRate", "MQL → SQL"], ["oppRate", "SQL → oportunidade"], ["winRate", "Taxa de fechamento"], ["avgTicket", "Ticket médio (R$)"], ["avgArr", "ARR médio (R$)"], ["defaultCpc", "CPC padrão (R$)"], ["fallbackCpcUpliftPerCompetitor", "Elasticidade CPC por concorrente"], ["fallbackCtrLossPerCompetitorAbove", "Perda de CTR por concorrente acima"], ["minDaysPerGroup", "Dias mínimos por grupo"], ["platformMonthlyCost", "Custo mensal da plataforma (R$)"]] as const).map(([k, l]) => <Field key={k} label={l}><input className="input" type="number" step="any" value={v[k]} onChange={(e) => set({ ...v, [k]: Number(e.target.value) })} /></Field>)}
            </div>
            <Field label="Fatores dos cenários (modo premissa)"><div className="row">{Object.entries(v.scenarioFactors).map(([k, f]: any) => <span key={k} className="row">{k} <input className="input sm" style={{ width: 70 }} type="number" step="0.1" value={f} onChange={(e) => set({ ...v, scenarioFactors: { ...v.scenarioFactors, [k]: Number(e.target.value) } })} /></span>)}</div></Field>
          </div>} />}
          {tab === "cadencia" && <SettingForm k="cadence" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="stack lg">
            <Note>Prazos contados a partir do envio efetivo da etapa anterior. Comunicações são suspensas automaticamente quando há resposta, negociação ou regularização, e sempre exigem aprovação humana individual.</Note>
            <div className="grid g3">
              {([["reminderDays", "Lembrete após (dias)"], ["notificationDays", "Notificação extrajudicial após (dias)"], ["revalidationHours", "Janela de revalidação antes do envio (h)"], ["regularizationDays", "Dias sem aparição para possível regularização"], ["regularizationMinRuns", "Consultas mínimas para considerar ausência"], ["recurrenceMinScore", "Score mínimo para reincidência"]] as const).map(([k, l]) => <Field key={k} label={l}><input className="input" type="number" value={v[k]} onChange={(e) => set({ ...v, [k]: Number(e.target.value) })} /></Field>)}
            </div>
          </div>} />}
          {tab === "operacao" && <>
            <SettingForm k="monitoring" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="grid g3">
              {([["globalDailyBudget", "Orçamento diário global (R$)"], ["globalMonthlyBudget", "Orçamento mensal global (R$)"], ["maxConcurrency", "Consultas simultâneas"], ["maxAttempts", "Tentativas por consulta"], ["retryBackoffMinutes", "Intervalo entre tentativas (min)"]] as const).map(([k, l]) => <Field key={k} label={l}><input className="input" type="number" value={v[k]} onChange={(e) => set({ ...v, [k]: Number(e.target.value) })} /></Field>)}
              <label className="check"><input type="checkbox" checked={v.schedulerEnabled} onChange={(e) => set({ ...v, schedulerEnabled: e.target.checked })} />Agendador ativo</label>
            </div>} />
            <div style={{ height: 14 }} />
            <SettingForm k="providers" title="Preços dos fornecedores (US$ por mil consultas)" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="grid g4">
              {Object.entries(v).map(([p, c]: any) => <Field key={p} label={p}><input className="input" type="number" step="any" value={c.costPer1k} onChange={(e) => set({ ...v, [p]: { ...c, costPer1k: Number(e.target.value) } })} /></Field>)}
            </div>} />
            <div style={{ height: 14 }} />
            <SettingForm k="retention" title="Retenção" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="grid g3">
              <Field label="Evidências (dias)"><input className="input" type="number" value={v.evidenceDays} onChange={(e) => set({ ...v, evidenceDays: Number(e.target.value) })} /></Field>
              <Field label="Respostas brutas (dias)"><input className="input" type="number" value={v.rawDays} onChange={(e) => set({ ...v, rawDays: Number(e.target.value) })} /></Field>
              <Note>Evidências sob preservação legal nunca são expurgadas. O expurgo mantém metadados e hash.</Note>
            </div>} />
          </>}
          {tab === "plano" && <FreePlan data={data} admin={admin} onSaved={reload} />}
          {tab === "integracoes" && <Integrations data={data} admin={admin} onSaved={reload} />}
          {tab === "ia" && <SettingForm k="ai" data={data} admin={admin} onSaved={reload} render={(v, set) => <div className="stack lg">
            <div className="row"><Badge tone={data.ai.configured ? "good" : "serious"}>{data.ai.configured ? "ANTHROPIC_API_KEY configurada" : "ANTHROPIC_API_KEY ausente — modo determinístico"}</Badge><span className="faint">Gasto no mês: US$ {data.ai.monthSpendUsd.toFixed(2)} de {v.monthlyBudgetUsd}</span></div>
            <div className="grid g3">
              <label className="check"><input type="checkbox" checked={v.enabled} onChange={(e) => set({ ...v, enabled: e.target.checked })} />IA habilitada</label>
              <Field label="Modelo"><select className="input" value={v.model} onChange={(e) => set({ ...v, model: e.target.value })}>{["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"].map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
              <Field label="Orçamento mensal (US$)"><input className="input" type="number" value={v.monthlyBudgetUsd} onChange={(e) => set({ ...v, monthlyBudgetUsd: Number(e.target.value) })} /></Field>
              <label className="check"><input type="checkbox" checked={v.semanticWithAi} onChange={(e) => set({ ...v, semanticWithAi: e.target.checked })} />Análise semântica de criativos inéditos com IA (cache por hash)</label>
            </div>
            <Note>Processamento determinístico primeiro; IA somente quando agrega valor. Dados mínimos são enviados ao modelo; conteúdo de anúncios e sites é marcado como não confiável (proteção contra prompt injection).</Note>
          </div>} />}
          {tab === "visual" && <SettingForm k="branding" data={data} admin={admin} onSaved={() => { reload(); location.reload(); }} render={(v, set) => <div className="grid g3">
            <Field label="Nome do produto"><input className="input" value={v.productName} onChange={(e) => set({ ...v, productName: e.target.value })} /></Field>
            <Field label="Empresa"><input className="input" value={v.company} onChange={(e) => set({ ...v, company: e.target.value })} /></Field>
            <Field label="Cor primária"><input className="input" type="color" value={v.primary} onChange={(e) => set({ ...v, primary: e.target.value })} /></Field>
            <Field label="Letra do logotipo"><input className="input" maxLength={2} value={v.logoText} onChange={(e) => set({ ...v, logoText: e.target.value })} /></Field>
            <Field label="URL do logotipo (opcional)"><input className="input" value={v.logoUrl || ""} onChange={(e) => set({ ...v, logoUrl: e.target.value })} /></Field>
            <Field label="Rodapé dos relatórios"><input className="input" value={v.reportFooter} onChange={(e) => set({ ...v, reportFooter: e.target.value })} /></Field>
          </div>} />}
          {tab === "usuarios" && <Users admin={admin} />}
          {tab === "conta" && <Account />}
        </>}
      </div>
    </>
  );
}
const labelCrit = (k: string) => ({ financial: "Impacto financeiro", frequency: "Frequência", above_brand: "Acima da marca", explicit_brand: "Uso explícito da marca", intent: "Intenção comercial", recurrence: "Reincidência", geographic: "Abrangência geográfica", confusion: "Potencial de confusão" } as any)[k] || k;

function SettingForm({ k, data, admin, onSaved, render, title }: { k: string; data: any; admin: boolean; onSaved: () => void; render: (v: any, set: (v: any) => void) => React.ReactNode; title?: string }) {
  const { toast } = useApp();
  const [v, setV] = useState<any>(data.settings[k]);
  useEffect(() => setV(data.settings[k]), [data]);
  const save = async () => { try { await api(`/settings/${k}`, { method: "PUT", body: v }); toast("Configuração salva"); onSaved(); } catch (e: any) { toast(e.message, true); } };
  return (
    <Card title={title} actions={admin && <><Button size="sm" tone="ghost" onClick={() => setV(data.defaults[k])}>Restaurar padrão</Button><Button size="sm" tone="primary" icon={<Save size={14} />} onClick={save}>Salvar</Button></>}>
      <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0 }}>{render(v, setV)}</fieldset>
    </Card>
  );
}

function Integrations({ data, admin, onSaved }: any) {
  const Ok = ({ ok }: { ok: boolean }) => ok ? <Badge tone="good"><CheckCircle2 size={12} />configurado</Badge> : <Badge tone="serious"><XCircle size={12} />não configurado</Badge>;
  return (
    <div className="stack lg">
      <Note>Credenciais nunca são armazenadas no banco nem exibidas na interface: são lidas de variáveis de ambiente do servidor (arquivo .env). Veja o README para a lista completa.</Note>
      <Card flush title="Status das integrações">
        <table className="t"><tbody>
          {data.providers.map((p: any) => <tr key={p.id}><td>Fornecedor SERP — {p.label}</td><td><Ok ok={p.configured} /></td><td className="faint">{p.id === "dataforseo" ? "DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD" : p.id === "serpapi" ? "SERPAPI_KEY" : p.id === "brightdata" ? "BRIGHTDATA_API_TOKEN / BRIGHTDATA_ZONE" : "sempre disponível (dados sintéticos)"}</td></tr>)}
          <tr><td>E-mail (SMTP)</td><td><Ok ok={data.env.smtp} /></td><td className="faint">SMTP_URL, SMTP_FROM — modo atual: {data.deliveryMode}</td></tr>
          <tr><td>Carimbo de tempo (RFC 3161)</td><td><Ok ok={data.env.tsa} /></td><td className="faint">TSA_URL (ex.: autoridade de carimbo do tempo credenciada ICP-Brasil)</td></tr>
          <tr><td>Microsoft Teams</td><td><Ok ok={data.env.teams} /></td><td className="faint">TEAMS_WEBHOOK_URL</td></tr>
          <tr><td>Webhook de alertas</td><td><Ok ok={data.env.webhook} /></td><td className="faint">ALERT_WEBHOOK_URL</td></tr>
          <tr><td>WhatsApp Business (Cloud API)</td><td><Ok ok={data.env.whatsapp} /></td><td className="faint">WHATSAPP_TOKEN, WHATSAPP_PHONE_ID</td></tr>
          <tr><td>Claude (Anthropic API)</td><td><Ok ok={data.ai.configured} /></td><td className="faint">ANTHROPIC_API_KEY, AI_MODEL</td></tr>
          <tr><td>Google Ads API / Auction Insights</td><td><Badge tone="warn">importação CSV</Badge></td><td className="faint">Conector OAuth depende de developer token e aprovação do Google; enquanto isso, importe relatórios em Inteligência financeira.</td></tr>
          <tr><td>GA4 / HubSpot / CRM</td><td><Badge tone="warn">importação CSV</Badge></td><td className="faint">Funil (leads, MQL, SQL, oportunidades, receita) via planilha.</td></tr>
        </tbody></table>
      </Card>
      <SettingForm k="delivery" title="Destinatários autorizados para relatórios agendados" data={data} admin={admin} onSaved={onSaved} render={(v, set) => <Field label="Domínios autorizados (vírgula)" hint="Usuários cadastrados são sempre autorizados."><input className="input" value={(v.authorizedRecipientDomains || []).join(", ")} onChange={(e) => set({ ...v, authorizedRecipientDomains: e.target.value.split(/[,\s]+/).filter(Boolean) })} /></Field>} />
    </div>
  );
}

function Brands({ admin }: { admin: boolean }) {
  const { toast, reloadMeta } = useApp();
  const { data, reload } = useApi("/brands");
  const [prod, setProd] = useState<any>(null);
  if (!data) return <Loading />;
  return (
    <div className="stack lg">
      {data.brands.map((b: any) => <BrandCard key={b.id} b={b} admin={admin} onSaved={() => { reload(); reloadMeta(); }} />)}
      <Card flush title="Produtos" actions={admin && <Button size="sm" icon={<Plus size={14} />} onClick={() => setProd({ name: "", avg_ticket: "", avg_arr: "" })}>Produto</Button>}>
        <Table rows={data.products} cols={[{ key: "name", label: "Produto" }, { key: "avg_ticket", label: "Ticket médio", num: true, render: (r: any) => r.avg_ticket ? brl(r.avg_ticket) : "padrão" }, { key: "avg_arr", label: "ARR médio", num: true, render: (r: any) => r.avg_arr ? brl(r.avg_arr) : "padrão" }]} />
      </Card>
      <Card flush title="Projetos"><Table rows={data.projects} cols={[{ key: "name", label: "Projeto" }, { key: "budget_monthly", label: "Orçamento mensal", num: true, render: (r: any) => brl(r.budget_monthly) }]} empty="Nenhum projeto." /></Card>
      {prod && <Modal title="Novo produto" onClose={() => setProd(null)} footer={<Button tone="primary" onClick={async () => { await api("/products", { body: prod }); toast("Produto criado"); setProd(null); reload(); reloadMeta(); }}>Salvar</Button>}>
        <div className="stack"><Field label="Nome"><input className="input" value={prod.name} onChange={(e) => setProd({ ...prod, name: e.target.value })} /></Field><Field label="Ticket médio (R$)"><input className="input" type="number" value={prod.avg_ticket} onChange={(e) => setProd({ ...prod, avg_ticket: Number(e.target.value) })} /></Field><Field label="ARR médio (R$)"><input className="input" type="number" value={prod.avg_arr} onChange={(e) => setProd({ ...prod, avg_arr: Number(e.target.value) })} /></Field></div>
      </Modal>}
    </div>
  );
}
function BrandCard({ b, admin, onSaved }: any) {
  const { toast } = useApp();
  const [f, setF] = useState({ company: b.company, name: b.name, own_domains: b.own_domains.join(", "), aliases: b.aliases.join(", ") });
  const save = async () => { await api(`/brands/${b.id}`, { method: "PUT", body: { ...f, own_domains: f.own_domains.split(/[,\s]+/).filter(Boolean), aliases: f.aliases.split(",").map((s) => s.trim()).filter(Boolean) } }); toast("Marca salva"); onSaved(); };
  return (
    <Card title={`Marca: ${b.name}`} actions={admin && <Button size="sm" tone="primary" icon={<Save size={14} />} onClick={save}>Salvar</Button>}>
      <fieldset disabled={!admin} style={{ border: 0, padding: 0, margin: 0 }} className="grid g2">
        <Field label="Empresa"><input className="input" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></Field>
        <Field label="Marca"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Domínios próprios" hint="Anúncios destes domínios são classificados como da própria marca."><input className="input" value={f.own_domains} onChange={(e) => setF({ ...f, own_domains: e.target.value })} /></Field>
        <Field label="Variações do nome" hint="Usadas para detectar uso explícito da marca."><input className="input" value={f.aliases} onChange={(e) => setF({ ...f, aliases: e.target.value })} /></Field>
      </fieldset>
    </Card>
  );
}

const ROLES: [string, string][] = [["admin", "Administrador"], ["marketing", "Marketing"], ["juridico", "Jurídico"], ["analista", "Analista (leitura)"]];
function Users({ admin }: { admin: boolean }) {
  const { toast } = useApp();
  const { data, reload, error } = useApi<any[]>(admin ? "/users" : null);
  const [nu, setNu] = useState<any>(null);
  if (!admin) return <Note>Somente administradores gerenciam usuários.</Note>;
  return (
    <Card flush title="Usuários e perfis" actions={<Button size="sm" icon={<Plus size={14} />} onClick={() => setNu({ name: "", email: "", role: "analista", password: "" })}>Usuário</Button>}>
      {error && <Note tone="crit">{error}</Note>}
      <Table rows={data || []} cols={[
        { key: "name", label: "Nome" }, { key: "email", label: "E-mail" },
        { key: "role", label: "Perfil", render: (u: any) => <select className="input sm" value={u.role} onChange={async (e) => { await api(`/users/${u.id}`, { method: "PUT", body: { role: e.target.value } }); reload(); }}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> },
        { key: "active", label: "Ativo", render: (u: any) => <input type="checkbox" checked={!!u.active} onChange={async (e) => { await api(`/users/${u.id}`, { method: "PUT", body: { role: u.role, active: e.target.checked } }); reload(); }} aria-label="Ativo" /> },
        { key: "created_at", label: "Criado", render: (u: any) => dt(u.created_at) },
      ]} />
      <div style={{ padding: 12 }} className="faint">Marketing: aprova comunicações (inclusive extrajudiciais com modelos validados). Jurídico: valida modelos e trechos jurídicos, revisa rejeições. Analista: leitura.</div>
      {nu && <Modal title="Novo usuário" onClose={() => setNu(null)} footer={<Button tone="primary" disabled={nu.password.length < 10} onClick={async () => { try { await api("/users", { body: nu }); toast("Usuário criado"); setNu(null); reload(); } catch (e: any) { toast(e.message, true); } }}>Criar</Button>}>
        <div className="stack">
          <Field label="Nome"><input className="input" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></Field>
          <Field label="E-mail"><input className="input" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></Field>
          <Field label="Perfil"><Seg value={nu.role} onChange={(v) => setNu({ ...nu, role: v })} options={ROLES} /></Field>
          <Field label="Senha inicial (mín. 10 caracteres)"><input className="input" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
        </div>
      </Modal>}
    </Card>
  );
}
function Account() {
  const { user, toast } = useApp();
  const [p, setP] = useState(""); const [p2, setP2] = useState("");
  return (
    <Card title="Minha conta">
      <dl className="kv"><dt>Nome</dt><dd>{user.name}</dd><dt>E-mail</dt><dd>{user.email}</dd><dt>Perfil</dt><dd>{user.role}</dd></dl>
      <div className="grid g3" style={{ marginTop: 14 }}>
        <Field label="Nova senha"><input className="input" type="password" value={p} onChange={(e) => setP(e.target.value)} /></Field>
        <Field label="Confirmar"><input className="input" type="password" value={p2} onChange={(e) => setP2(e.target.value)} /></Field>
        <div style={{ alignSelf: "end" }}><Button tone="primary" disabled={p.length < 10 || p !== p2} onClick={async () => { try { await api("/me/password", { method: "PUT", body: { password: p } }); toast("Senha alterada"); setP(""); setP2(""); } catch (e: any) { toast(e.message, true); } }}>Alterar senha</Button></div>
      </div>
    </Card>
  );
}

const FREE_STATUS: Record<string, [string, string]> = { disponivel: ["disponível", "info"], em_uso: ["em uso", "good"], configurado: ["configurado", "good"], pendente: ["configurar", "warn"] };
function FreePlan({ data, admin, onSaved }: any) {
  const { toast, reloadMeta } = useApp();
  const { data: stack, reload } = useApi("/free-stack");
  const on = !!data.settings.plan?.freeMode;
  const toggle = async () => {
    try { await api("/settings/plan", { method: "PUT", body: { freeMode: !on } }); toast(!on ? "Modo sem integrações pagas ativado" : "Modo sem integrações pagas desativado"); onSaved(); reload(); reloadMeta(); }
    catch (e: any) { toast(e.message, true); }
  };
  return (
    <div className="stack lg">
      <Card title="Modo sem integrações pagas" actions={admin && <Button tone={on ? "" : "primary"} onClick={toggle}>{on ? "Desativar" : "Ativar"}</Button>}>
        <div className="stack">
          <div className="row"><Badge tone={on ? "good" : ""}>{on ? "ativo" : "inativo"}</Badge><span>Quando ativo, a plataforma <b>nunca</b> gera cobrança: fornecedores SERP pagos, a API de IA e o WhatsApp Business ficam bloqueados mesmo com credenciais no .env. O SerpApi só é usado dentro da cota do plano gratuito e pausa quando ela acaba.</span></div>
          <Note tone="warn">O que se perde: volume. A cota gratuita do SerpApi (250 buscas/mês por padrão) é uma amostra pequena, com uma cidade por execução em rodízio. A coleta automática continua sem depender de pessoas, mas não equivale a monitoramento 24h de todas as cidades, e é sempre apresentada como amostral.</Note>
        </div>
      </Card>
      <Card flush title="Pilha gratuita" sub="equivalente sem custo para cada integração">
        {!stack ? <Loading /> : <Table id="free-stack" rows={stack.items} cols={[
          { key: "label", label: "Função" },
          { key: "free", label: "Opção gratuita", className: "wrap" },
          { key: "status", label: "Situação", render: (r: any) => <Badge tone={FREE_STATUS[r.status]?.[1]}>{FREE_STATUS[r.status]?.[0] || r.status}</Badge> },
          { key: "paidAlternative", label: "Alternativa paga", className: "wrap" },
        ]} />}
      </Card>
      <SettingForm k="automation" title="Fontes automáticas" data={data} admin={admin} onSaved={onSaved} render={(v, set) => <div className="grid g4">
        <Field label="Cota mensal gratuita do SerpApi" hint="buscas/mês do plano gratuito"><input className="input" type="number" min={0} value={v.freeQuota.serpapi} onChange={(e) => set({ ...v, freeQuota: { ...v.freeQuota, serpapi: Number(e.target.value) } })} /></Field>
        <Field label="Reserva p/ Transparência (%)"><input className="input" type="number" min={0} max={100} value={v.freeQuota.reservePct} onChange={(e) => set({ ...v, freeQuota: { ...v.freeQuota, reservePct: Number(e.target.value) } })} /></Field>
        <Field label="Limite por hora"><input className="input" type="number" min={1} value={v.freeQuota.perHour} onChange={(e) => set({ ...v, freeQuota: { ...v.freeQuota, perHour: Number(e.target.value) } })} /></Field>
        <Field label="Anunciantes na Transparência"><input className="input" type="number" min={0} max={50} value={v.transparency.maxAdvertisers} onChange={(e) => set({ ...v, transparency: { ...v.transparency, maxAdvertisers: Number(e.target.value) } })} /></Field>
        <Field label="Filtro de campanha (Google Ads)" hint="parte do nome da campanha de marca; vazio = todas de Pesquisa"><input className="input" value={v.googleAds.campaignFilter} onChange={(e) => set({ ...v, googleAds: { ...v.googleAds, campaignFilter: e.target.value } })} /></Field>
        <Field label="Sincronizar Google Ads a cada (h)"><input className="input" type="number" min={1} max={24} value={v.googleAds.syncEveryHours} onChange={(e) => set({ ...v, googleAds: { ...v.googleAds, syncEveryHours: Number(e.target.value) } })} /></Field>
        <Field label="Ler caixa de relatórios a cada (min)"><input className="input" type="number" min={15} value={v.mailbox.everyMinutes} onChange={(e) => set({ ...v, mailbox: { ...v.mailbox, everyMinutes: Number(e.target.value) } })} /></Field>
        <Field label="Remetentes aceitos" hint="separados por vírgula"><input className="input" value={(v.mailbox.senders || []).join(", ")} onChange={(e) => set({ ...v, mailbox: { ...v.mailbox, senders: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) } })} /></Field>
      </div>} />
      <SettingForm k="assisted" title="Coleta assistida — metas" data={data} admin={admin} onSaved={onSaved} render={(v, set) => <div className="grid g3">
        <Field label="Meta de capturas por pessoa/dia"><input className="input" type="number" min={1} value={v.defaultCapturesPerDay} onChange={(e) => set({ ...v, defaultCapturesPerDay: Number(e.target.value) })} /></Field>
        <Field label="Segundos por captura (estimativa)"><input className="input" type="number" min={5} value={v.secondsPerCapture} onChange={(e) => set({ ...v, secondsPerCapture: Number(e.target.value) })} /></Field>
        <Field label="Dias úteis por mês"><input className="input" type="number" min={1} max={31} value={v.workdaysPerMonth} onChange={(e) => set({ ...v, workdaysPerMonth: Number(e.target.value) })} /></Field>
      </div>} />
      <Card title="Configuração gratuita recomendada (.env)">
        <pre className="mono" style={{ fontSize: 12, whiteSpace: "pre-wrap", margin: 0 }}>{`TSA_URL=https://freetsa.org/tsr          # carimbo RFC 3161 gratuito (sem validade ICP-Brasil)
SMTP_URL=smtp://usuario:senha@smtp.office365.com:587   # e-mail corporativo já contratado
TEAMS_WEBHOOK_URL=...                     # webhook de entrada do Microsoft Teams
SERPAPI_KEY=...                           # conta no plano gratuito (cota imposta pela plataforma)
GOOGLE_ADS_DEVELOPER_TOKEN=...            # API do Google Ads (gratuita; token aprovado pelo Google)
GOOGLE_ADS_CLIENT_ID=... GOOGLE_ADS_CLIENT_SECRET=... GOOGLE_ADS_REFRESH_TOKEN=...
GOOGLE_ADS_CUSTOMER_ID=123-456-7890       # conta da marca (GOOGLE_ADS_LOGIN_CUSTOMER_ID se acessar via MCC)
IMAP_HOST=outlook.office365.com IMAP_USER=relatorios@empresa IMAP_PASSWORD=...   # caixa dedicada aos relatórios agendados
# deixe em branco: DATAFORSEO_*, BRIGHTDATA_*, ANTHROPIC_API_KEY, WHATSAPP_*`}</pre>
      </Card>
    </div>
  );
}
