import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, FileText, Mail, Search, Plus, Pencil, Image as ImageIcon, Globe } from "lucide-react";
import { api, useApi, useApp, useFilters, brl, pct, num, dt, download, qs, canEdit } from "../lib";
import { Card, Badge, Table, Loading, ErrorBox, ScoreBadge, Tabs, Button, Note, Modal, Field, BarList, Empty, Tip } from "../ui";
import { TimeChart, BrazilMap } from "../charts";
import { FilterBar } from "../FilterBar";
import { PS_TONE } from "./Intelligence";

export default function AdvertiserDetail() {
  const { id } = useParams();
  const { query, filters } = useFilters();
  const { meta, user, toast } = useApp();
  const nav = useNavigate();
  const [tab, setTab] = useState("visao");
  const [edit, setEdit] = useState(false);
  const [contact, setContact] = useState(false);
  const [finder, setFinder] = useState(false);
  const { data: d, error, loading, reload } = useApi(`/advertisers/${id}${query}`, [id, query]);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !d) return <Loading rows={10} />;
  const a = d.advertiser; const bd = a.score_breakdown || {};
  const openCase = async () => { const r = await api(`/advertisers/${id}/open-case`, { body: {} }); toast(r.existing ? `Caso #${r.caseId} já está aberto` : `Caso #${r.caseId} aberto; comunicação aguardando aprovação`); nav("/aprovacoes"); };
  const enrich = async () => { const r = await api(`/advertisers/${id}/enrich`, { body: {} }); toast(r.skipped ? r.reason : r.error ? r.error : `Enriquecimento concluído (${Object.keys(r.found || {}).length} campos)`, !!(r.error || r.skipped)); reload(); };
  return (
    <>
      <div className="page-head">
        <div>
          <a className="faint row" style={{ cursor: "pointer", fontSize: 12 }} onClick={() => nav("/anunciantes")}><ArrowLeft size={14} />Anunciantes</a>
          <h1 className="row">{a.name}<ScoreBadge score={a.score} level={a.score_level} />{a.is_demo ? <Badge tone="warn">fictício (demonstração)</Badge> : null}</h1>
          <p>{a.primary_domain} · {meta.categories[a.category] || a.category}{a.cnpj ? ` · CNPJ ${a.cnpj}` : ""} · visto pela primeira vez em {dt(a.first_seen)}</p>
        </div>
        <div className="row">
          {a.primary_domain && !a.is_demo && <a className="btn" href={`https://adstransparency.google.com/?region=BR&domain=${encodeURIComponent(a.primary_domain)}`} target="_blank" rel="noopener noreferrer" title="Consulta manual e gratuita no Centro de Transparência de Anúncios do Google">Transparência de anúncios ↗</a>}
          <Button icon={<FileText size={16} />} onClick={() => download(`/reports/anunciante${qs({ ...filters, advertiserId: id, format: "pdf" })}`)}>Dossiê PDF</Button>
          {canEdit(user) && <><Button icon={<Search size={16} />} onClick={enrich}>Enriquecer</Button><Button icon={<Pencil size={16} />} onClick={() => setEdit(true)}>Editar</Button><Button tone="primary" icon={<Mail size={16} />} onClick={openCase}>Abrir caso / notificar</Button></>}
        </div>
      </div>
      <FilterBar compact />
      <Tabs value={tab} onChange={setTab} tabs={[["visao", "Visão geral"], ["ocorrencias", `Ocorrências (${d.observations.total})`], ["criativos", "Criativos"], ["cadastro", "Cadastro e contatos"], ["casos", `Casos e acordos (${d.cases.length})`]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "visao" && <div className="stack lg">
          <div className="grid g3">
            <Card title="Composição do Brand Impact Score" sub={<>janela de {bd.windowDays || 30} dias · confiança {pct(a.score_confidence, 0)} <Tip>Cada critério é normalizado em 0–1 e multiplicado pelo peso configurado. Critérios sem dados têm o peso redistribuído (sem penalizar nem inflar). Classificação indicativa — enquadramento jurídico é humano.</Tip></>}>
              {bd.breakdown ? <><BarList items={bd.breakdown} value={(r) => r.points} max={Math.max(...bd.breakdown.map((b: any) => b.points), 1)} label={(r) => <span title={`peso ${r.weight} · efetivo ${r.effectiveWeight}% · valor ${r.value ?? "sem dados"}`}>{r.label}{r.value === null ? <span className="faint"> (sem dados)</span> : ""}</span>} format={(v, r) => `${num(v, 1)} pts`} />
                <p style={{ fontSize: 12.5 }}>{bd.justification}</p><p className="faint" style={{ fontSize: 12 }}>Base: {bd.runs} consultas com aparição, {bd.occurrences} ocorrências. Atualizado {dt(a.score_updated_at)}.</p></> : <Empty>Score ainda não calculado.</Empty>}
            </Card>
            <Card title="Evolução do score"><TimeChart data={d.scoreHistory.map((h: any) => ({ date: h.at.slice(0, 16).replace("T", " "), score: h.score }))} keys={[{ key: "score", name: "Score" }]} fmt={(v) => num(v, 0)} /></Card>
            <Card title="Recomendações">
              <ul style={{ margin: 0, paddingLeft: 18 }} className="stack">{d.recommendations.map((r: string) => <li key={r}>{r}</li>)}</ul>
              {d.impact && <div style={{ marginTop: 14 }}><dl className="kv" style={{ gridTemplateColumns: "1fr auto" }}><dt>Participação no impacto</dt><dd className="num">{pct(d.impact.share)}</dd><dt>Sobrecusto estimado</dt><dd className="num">{brl(d.impact.extraSpend)}</dd><dt>Receita em risco</dt><dd className="num">{brl(d.impact.revenueAtRisk)}</dd></dl><p className="faint" style={{ fontSize: 11.5 }}>Cenário provável; ver metodologia em Inteligência Financeira.</p></div>}
              {d.partner && <Note>Possui cadastro como parceiro: <b>{d.partner.name}</b>. Ocorrências são classificadas pelas regras do canal.</Note>}
            </Card>
          </div>
          <div className="grid g2">
            <Card title="Consultas com aparição por dia"><TimeChart data={d.series} keys={[{ key: "incidence", name: "Incidência" }]} fmt={(v) => pct(v, 0)} area /></Card>
            <Card title="Onde aparece">{d.geo.length ? <div className="grid g2"><BrazilMap data={d.geo} height={260} /><BarList items={d.geo.slice(0, 8)} value={(r) => r.incidence} label={(r) => r.key} format={(v) => pct(v)} /></div> : <Empty>Sem ocorrências no período.</Empty>}</Card>
          </div>
        </div>}
        {tab === "ocorrencias" && <Card flush>
          <Table id="adv-occ" rows={d.observations.rows} maxHeight={620} cols={[
            { key: "observed_at", label: "Observado", render: (r) => dt(r.observed_at, r.tz) },
            { key: "term", label: "Termo" }, { key: "municipality", label: "Município", render: (r) => `${r.municipality}/${r.uf}` }, { key: "device", label: "Disp." },
            { key: "position", label: "Pos.", num: true }, { key: "title", label: "Título", className: "wrap" },
            { key: "partner_status", label: "Status", render: (r) => <Badge tone={PS_TONE[r.partner_status]}>{meta.partnerStatus[r.partner_status]?.label || r.partner_status}</Badge> },
            { key: "shot_id", label: "Evidência", render: (r) => r.shot_id ? <a className="btn sm ghost" onClick={() => nav(`/evidencias?id=${r.shot_id}`)}><ImageIcon size={14} />abrir</a> : "—" },
          ]} />
          <p className="faint" style={{ padding: "0 12px", fontSize: 12 }}>Exibindo as 30 mais recentes de {d.observations.total}. A exibição de um anúncio para um termo não comprova a compra da palavra-chave (pode ser correspondência ampla).</p>
        </Card>}
        {tab === "criativos" && <div className="stack lg"><div className="grid g3">{d.library.map((c: any) => <div key={c.ad_hash} className="card" style={{ padding: 14 }}><div className="faint" style={{ fontSize: 12 }}>{c.display_url}</div><div style={{ color: "var(--s1)", fontWeight: 550 }}>{c.title}</div><div className="muted" style={{ fontSize: 13 }}>{c.description}</div><div className="row" style={{ gap: 4, marginTop: 8 }}>{(c.semantic?.flags || []).map((f: any) => <Badge key={f.key}>{f.label}</Badge>)}</div><div className="faint" style={{ fontSize: 12, marginTop: 8 }}>{c.appearances}× · {dt(c.first_seen)} – {dt(c.last_seen)}</div></div>)}{!d.library.length && <Empty>Sem criativos no período.</Empty>}</div><TransparencyCard id={Number(id)} /></div>}
        {tab === "cadastro" && <div className="grid g2" style={{ alignItems: "start" }}>
          <Card title="Dados enriquecidos" sub="fonte, data e confiança de cada informação" flush>
            <Table rows={d.facts} empty="Nenhum dado enriquecido. Use “Enriquecer”." cols={[
              { key: "field", label: "Campo" }, { key: "value", label: "Valor", className: "wrap" },
              { key: "source", label: "Fonte", className: "wrap", render: (r) => <span className="faint" style={{ fontSize: 12 }}>{r.source}</span> },
              { key: "obtained_at", label: "Obtido em", render: (r) => dt(r.obtained_at) },
              { key: "confidence", label: "Conf.", num: true, render: (r) => pct(r.confidence, 0) },
              { key: "validation", label: "Validação", render: (r) => canEdit(user) ? <select className="input sm" value={r.validation} onChange={async (e) => { await api(`/advertiser-facts/${r.id}`, { method: "PUT", body: { value: r.value, validation: e.target.value } }); reload(); }}><option value="pendente">pendente</option><option value="validado">validado</option><option value="rejeitado">rejeitado</option></select> : r.validation },
            ]} />
          </Card>
          <div className="stack lg">
            <Card title="Domínios" flush><Table rows={d.domains.map((x: any) => ({ ...x, id: x.domain }))} cols={[{ key: "domain", label: "Domínio", render: (r) => <span className="row"><Globe size={14} />{r.domain}</span> }, { key: "source", label: "Fonte" }, { key: "confidence", label: "Conf.", render: (r) => pct(r.confidence, 0) }]} /></Card>
            <Card title="Contatos" actions={canEdit(user) && <><Button size="sm" icon={<Search size={14} />} onClick={() => setFinder(true)}>Localizar contato</Button><Button size="sm" icon={<Plus size={14} />} onClick={() => setContact(true)}>Adicionar</Button></>} flush>
              <Table rows={d.contacts} empty="Nenhum contato. Comunicações não podem ser enviadas sem destinatário válido." cols={[
                { key: "name", label: "Nome" }, { key: "role", label: "Cargo/área", render: (r) => [r.role, r.area].filter(Boolean).join(" · ") || "—" }, { key: "email", label: "E-mail" },
                { key: "source", label: "Fonte", render: (r) => <span className="faint" style={{ fontSize: 12 }}>{r.source}</span> },
                { key: "invalid", label: "Status", render: (r) => r.invalid ? <Badge tone="crit">inválido</Badge> : <Badge tone={r.validation === "validado" ? "good" : "warn"} title={r.validation === "sugerido" ? "E-mail deduzido: não é usado como destinatário até ser validado" : undefined}>{r.validation}</Badge> },
                { key: "x", label: "", render: (r) => canEdit(user) && <Button size="sm" tone="ghost" onClick={async () => { await api(`/contacts/${r.id}`, { method: "PUT", body: { ...r, invalid: r.invalid ? 0 : 1 } }); reload(); }}>{r.invalid ? "Reativar" : "Marcar inválido"}</Button> },
                { key: "v", label: "", render: (r) => canEdit(user) && !r.invalid && r.validation !== "validado" && <Button size="sm" tone="ghost" onClick={async () => { if (!confirm(`Confirmar ${r.email}?\n\nSó valide se o e-mail foi confirmado pela própria pessoa, pela empresa ou por fonte oficial. E-mails validados podem ser usados como destinatários de notificações.`)) return; await api(`/contacts/${r.id}`, { method: "PUT", body: { ...r, validation: "validado" } }); reload(); }}>Validar</Button> },
              ]} />
            </Card>
            <Card title="Observações internas"><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{a.notes || <span className="faint">—</span>}</p></Card>
          </div>
        </div>}
        {tab === "casos" && <div className="grid g2" style={{ alignItems: "start" }}>
          <Card title="Casos" flush><Table rows={d.cases} onRow={(r) => nav(`/casos?id=${r.id}`)} cols={[{ key: "id", label: "#" }, { key: "status", label: "Status", render: (r) => meta.caseStatus[r.status] || r.status }, { key: "recurrence", label: "Reincidência", render: (r) => r.recurrence ? <Badge tone="serious">sim</Badge> : "não" }, { key: "opened_at", label: "Aberto", render: (r) => dt(r.opened_at) }, { key: "closed_at", label: "Encerrado", render: (r) => dt(r.closed_at) }]} /></Card>
          <Card title="Comunicações" flush><Table rows={d.communications} onRow={(r) => nav(`/aprovacoes?id=${r.id}`)} cols={[{ key: "id", label: "#" }, { key: "kind", label: "Tipo", render: (r) => meta.commKinds[r.kind]?.label || r.kind }, { key: "status", label: "Status" }, { key: "created_at", label: "Criada", render: (r) => dt(r.created_at) }, { key: "sent_at", label: "Enviada", render: (r) => dt(r.sent_at) }]} /></Card>
          <Card title="Acordos" flush className="span2"><Table rows={d.agreements} onRow={() => nav("/acordos")} cols={[{ key: "id", label: "#" }, { key: "signed_at", label: "Assinado", render: (r) => dt(r.signed_at) }, { key: "status", label: "Status" }, { key: "commitments", label: "Compromissos", className: "wrap" }]} /></Card>
        </div>}
      </div>
      {edit && <EditAdvertiser a={a} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {finder && <ContactFinder adv={a} onClose={() => setFinder(false)} onSaved={reload} />}
      {contact && <AddContact id={a.id} onClose={() => setContact(false)} onSaved={() => { setContact(false); reload(); }} />}
    </>
  );
}

function EditAdvertiser({ a, onClose, onSaved }: any) {
  const { meta, toast } = useApp();
  const [f, setF] = useState({ name: a.name, legal_name: a.legal_name || "", cnpj: a.cnpj || "", website: a.website || "", country: a.country || "", sector: a.sector || "", products_services: a.products_services || "", category: a.category, notes: a.notes || "" });
  const save = async () => { await api(`/advertisers/${a.id}`, { method: "PUT", body: f }); toast("Cadastro atualizado (correções registradas com sua autoria)"); onSaved(); };
  return (
    <Modal title="Editar anunciante" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save}>Salvar</Button></>}>
      <div className="grid g2">
        {([["name", "Nome"], ["legal_name", "Razão social"], ["cnpj", "CNPJ"], ["website", "Site"], ["country", "País"], ["sector", "Setor"]] as const).map(([k, l]) => <Field key={k} label={l}><input className="input" value={(f as any)[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
        <Field label="Categoria"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(meta.categories).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</select></Field>
        <Field label="Produtos/serviços"><input className="input" value={f.products_services} onChange={(e) => setF({ ...f, products_services: e.target.value })} /></Field>
        <div className="span2"><Field label="Observações"><textarea className="textarea" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
      </div>
    </Modal>
  );
}
function AddContact({ id, onClose, onSaved }: any) {
  const [f, setF] = useState({ name: "", role: "", area: "", email: "", phone: "", source: "" });
  const save = async () => { await api(`/advertisers/${id}/contacts`, { body: f }); onSaved(); };
  return (
    <Modal title="Adicionar contato" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" onClick={save} disabled={!f.email}>Salvar</Button></>}>
      <div className="grid g2">{([["name", "Nome"], ["role", "Cargo"], ["area", "Área"], ["email", "E-mail"], ["phone", "Telefone"], ["source", "Fonte da informação"]] as const).map(([k, l]) => <Field key={k} label={l}><input className="input" value={(f as any)[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}</div>
    </Modal>
  );
}

/** Criativos do Centro de Transparência de Anúncios (Google, Brasil) obtidos automaticamente via SerpApi. */
function TransparencyCard({ id }: { id: number }) {
  const { user, toast } = useApp();
  const { data, reload } = useApi(`/advertisers/${id}/transparency`, [id]);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const demo = data.creatives.some((c: any) => c.is_demo);
  return (
    <Card flush title="Centro de Transparência de Anúncios (Brasil)" sub="criativos de texto informados pelo Google · consulta semanal automática"
      actions={canEdit(user) && data.configured && <Button size="sm" loading={busy} onClick={async () => { setBusy(true); try { const r = await api(`/advertisers/${id}/transparency`, { method: "POST" }); toast(`${r.creatives} criativos registrados (evidência gravada).`); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); } }}>Consultar agora</Button>}>
      {demo && <div style={{ padding: "10px 12px 0" }}><Note tone="warn">Criativos de <b>demonstração (fictícios)</b>.</Note></div>}
      <Table id="transparency" rows={data.creatives} empty={data.configured ? "Nenhum criativo registrado ainda." : "Configure SERPAPI_KEY para consultar automaticamente (usa a reserva da cota gratuita)."} cols={[
        { key: "creative_id", label: "Criativo", render: (r) => r.details_link ? <a href={r.details_link} target="_blank" rel="noopener noreferrer">{r.creative_id} ↗</a> : <span className="mono">{r.creative_id}</span> },
        { key: "tc_advertiser", label: "Anunciante verificado", render: (r) => r.tc_advertiser || "—" },
        { key: "target_domain", label: "Domínio de destino", render: (r) => r.target_domain || "—" },
        { key: "first_shown", label: "Primeira exibição", render: (r) => dt(r.first_shown) },
        { key: "last_shown", label: "Última exibição", render: (r) => dt(r.last_shown) },
        { key: "days_shown", label: "Dias", num: true, render: (r) => num(r.days_shown) },
        { key: "fetched_at", label: "Consultado em", hidden: true, render: (r) => dt(r.fetched_at) },
      ]} />
      <p className="faint" style={{ padding: "0 12px", fontSize: 12 }}>O Centro de Transparência não informa palavras-chave contratadas nem localidades: um criativo listado não prova lance na marca.</p>
    </Card>
  );
}

/** Busca booleana (Google + LinkedIn) para associar nome a e-mail. Resultado é sempre SUGESTÃO. */
function ContactFinder({ adv, onClose, onSaved }: { adv: any; onClose: () => void; onSaved: () => void }) {
  const { meta, toast } = useApp();
  const [f, setF] = useState({ name: "", role: "", area: "marketing", company: adv.name || adv.legal_name || "", domain: adv.primary_domain || "" });
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const serp = meta.providers.find((p: any) => p.id === "serpapi");
  const go = async (runSearch: boolean) => {
    setBusy(runSearch ? "run" : "build");
    try { setR(await api(`/advertisers/${adv.id}/contact-finder`, { body: { ...f, runSearch } })); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(null); }
  };
  const save = async (c: { name?: string; role?: string; email: string; confidence: number; basis: string; profileUrl?: string }) => {
    try { await api(`/advertisers/${adv.id}/contacts/suggested`, { body: { ...c, area: f.area, lookupId: r?.lookupId } }); toast(`${c.email} salvo como sugerido (não é usado em envios até ser validado).`); onSaved(); }
    catch (e: any) { toast(e.message, true); }
  };
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copiado"));
  const MX: Record<string, [string, string]> = { aceita_email: ["domínio recebe e-mail (MX)", "good"], sem_mx: ["domínio sem servidor de e-mail", "crit"], nao_verificado: ["MX não verificado", "warn"] };
  return (
    <Modal wide title="Localizar contato — busca booleana" onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="stack lg">
        <Note>A plataforma monta as buscas e, se você pedir, executa as do Google pelo SerpApi, lendo apenas título e trecho dos resultados. O LinkedIn é aberto por você, logado; a plataforma não acessa o LinkedIn. O e-mail é <b>deduzido</b> do padrão da empresa e entra como <b>sugerido</b>: só vira destinatário depois de confirmado com a pessoa ou com fonte oficial. Nenhuma caixa de e-mail é testada.</Note>
        <div className="grid g3">
          <Field label="Nome do contato" hint="vazio = procurar pessoas por cargo"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Maria Souza" /></Field>
          <Field label="Cargos / termos" hint="separados por vírgula"><input className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} placeholder="marketing, jurídico, mídia paga" /></Field>
          <Field label="Área (para o cadastro)"><select className="input" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}><option value="marketing">Marketing</option><option value="juridico">Jurídico</option><option value="comercial">Comercial</option><option value="">Outra</option></select></Field>
          <Field label="Empresa"><input className="input" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></Field>
          <Field label="Domínio de e-mail"><input className="input" value={f.domain} onChange={(e) => setF({ ...f, domain: e.target.value })} /></Field>
          <div className="row" style={{ alignItems: "end", gap: 8 }}>
            <Button loading={busy === "build"} disabled={!!busy || !f.company || !f.domain} onClick={() => go(false)}>Montar buscas</Button>
            <Button tone="primary" icon={<Search size={14} />} loading={busy === "run"} disabled={!!busy || !serp?.configured || !f.company || !f.domain} onClick={() => go(true)} title={serp?.configured ? "Consome até 3 buscas da reserva da cota do SerpApi" : "Configure SERPAPI_KEY"}>Executar no Google</Button>
          </div>
        </div>
        {r && <>
          <Card flush title="Buscas booleanas" sub={<Badge tone={MX[r.mx.status]?.[1]}>{r.domain}: {MX[r.mx.status]?.[0]}</Badge>}>
            <Table id="cf-queries" rows={[...r.queries.google.map((g: any) => ({ ...g, where: "Google" })), { id: "li", where: "LinkedIn", label: "Pessoas (abrir logado)", query: r.queries.linkedin.query, url: r.queries.linkedin.url }]} cols={[
              { key: "where", label: "Onde" }, { key: "label", label: "Objetivo" },
              { key: "query", label: "String booleana", className: "wrap", render: (x: any) => <span className="mono" style={{ fontSize: 12 }}>{x.query}</span> },
              { key: "a", label: "", render: (x: any) => <span className="row" style={{ flexWrap: "nowrap" }}><Button size="sm" tone="ghost" onClick={() => copy(x.query)}>Copiar</Button><a className="btn sm" href={x.url} target="_blank" rel="noopener noreferrer">Abrir ↗</a></span> },
            ]} />
          </Card>
          {r.name && <Card flush title={`E-mails sugeridos para ${r.name}`} sub={r.pattern ? `padrão do domínio: ${r.pattern.label} (${r.pattern.count} evidência${r.pattern.count > 1 ? "s" : ""})` : "padrão do domínio não identificado — confiança baixa"}>
            <Table id="cf-cands" rows={r.candidates.map((c: any) => ({ ...c, id: c.email }))} cols={[
              { key: "email", label: "E-mail", render: (c: any) => <span className="mono">{c.email}</span> },
              { key: "pattern", label: "Padrão" }, { key: "confidence", label: "Confiança", num: true, render: (c: any) => pct(c.confidence, 0) },
              { key: "basis", label: "Base", className: "wrap", render: (c: any) => <span className="faint" style={{ fontSize: 12 }}>{c.basis}</span> },
              { key: "s", label: "", render: (c: any) => <Button size="sm" onClick={() => save({ name: r.name, role: f.role || undefined, email: c.email, confidence: c.confidence, basis: c.basis })}>Salvar como sugerido</Button> },
            ]} />
          </Card>}
          {r.searches.length > 0 && <Card flush title="Perfis encontrados (título e trecho do Google)" sub={`${r.people.length} perfis · ${r.searches.length} buscas registradas como evidência`}>
            <Table id="cf-people" rows={r.people.map((p: any) => ({ ...p, id: p.url }))} empty="Nenhum perfil do LinkedIn nos resultados." cols={[
              { key: "name", label: "Nome", render: (p: any) => <a href={p.url} target="_blank" rel="noopener noreferrer">{p.name} ↗</a> },
              { key: "headline", label: "Cargo / empresa (do título)", className: "wrap" },
              { key: "suggestion", label: "E-mail sugerido", render: (p: any) => p.suggestion ? <span className="mono" style={{ fontSize: 12 }}>{p.suggestion.email} · {pct(p.suggestion.confidence, 0)}</span> : "—" },
              { key: "s", label: "", render: (p: any) => p.suggestion && <Button size="sm" onClick={() => save({ name: p.name, role: p.headline, email: p.suggestion.email, confidence: p.suggestion.confidence, basis: p.suggestion.basis, profileUrl: p.url })}>Salvar como sugerido</Button> },
            ]} />
          </Card>}
          {r.publicEmails.length > 0 && <Card flush title="E-mails do domínio citados publicamente">
            <Table id="cf-public" rows={r.publicEmails.map((e: any) => ({ ...e, id: e.email }))} cols={[
              { key: "email", label: "E-mail", render: (e: any) => <span className="mono">{e.email}</span> },
              { key: "context", label: "Trecho", className: "wrap", render: (e: any) => <span className="faint" style={{ fontSize: 12 }}>{e.context}</span> },
              { key: "url", label: "Fonte", render: (e: any) => <a href={e.url} target="_blank" rel="noopener noreferrer">abrir ↗</a> },
            ]} />
          </Card>}
          <Note tone="warn">{r.warning}</Note>
        </>}
      </div>
    </Modal>
  );
}
