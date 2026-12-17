import { useEffect, useState } from "react";
import { Download, Upload, KeyRound, Plus, Trash2, Wand2, PencilLine, Copy, MonitorSmartphone } from "lucide-react";
import { api, useApi, useApp, num, pct, dt, canEdit, useDebounced, download } from "../lib";
import { Card, Stat, Badge, Table, Tabs, Loading, ErrorBox, Note, Button, Field, Seg, Modal, Empty, BarList } from "../ui";
import { RunDrawer } from "./Monitoring";

const REVIEW: Record<string, [string, string]> = {
  ok: ["reconhecidos", "good"], anotar: ["anotar", "serious"], anotado: ["anotado", "info"], sem_anuncios: ["sem anúncios", ""],
};

export default function Assisted() {
  const { meta } = useApp();
  const [tab, setTab] = useState("visao");
  return (
    <>
      <div className="page-head"><div><h1>Coleta assistida</h1>
        <p>Modo sem integrações pagas: colaboradores fazem a busca no próprio navegador e registram a página com a extensão Atalaia ou por envio manual.
          Nada é pesquisado ou clicado automaticamente. A localização é a real de quem buscou e fica registrada como <b>declarada</b>.</p></div></div>
      {meta.plan?.freeMode ? <Note tone="good">Modo sem integrações pagas <b>ativo</b>: fornecedores SERP pagos, IA por API e WhatsApp estão bloqueados.</Note>
        : <Note>Disponível em qualquer modo. Para bloquear todas as integrações pagas, ative o modo sem custo em Configurações → Plano sem custo.</Note>}
      <Tabs value={tab} onChange={setTab} tabs={[["visao", "Capturas"], ["enviar", "Enviar captura"], ["extensao", "Extensão e tokens"], ["capacidade", "Capacidade"]]} />
      <div style={{ marginTop: 14 }}>
        {tab === "visao" && <Overview />}
        {tab === "enviar" && <UploadForm onDone={() => setTab("visao")} />}
        {tab === "extensao" && <Extension />}
        {tab === "capacidade" && <Capacity />}
      </div>
    </>
  );
}

function Overview() {
  const { user } = useApp();
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi(`/capture/overview?days=${days}`, [days]);
  const [open, setOpen] = useState<number | null>(null);
  const [annotate, setAnnotate] = useState<number | null>(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Loading />;
  return (
    <div className="stack lg">
      <div className="row between"><Seg value={days} onChange={setDays} options={[[7, "7 dias"], [30, "30 dias"], [90, "90 dias"]]} /></div>
      <div className="grid g5">
        <Stat label="Capturas registradas" value={num(data.total)} foot={`últimos ${days} dias`} kind="operacional" />
        <Stat label="Com anúncio de terceiro" value={num(data.withCompetitor)} foot={data.total ? pct(data.withCompetitor / data.total) + " das capturas" : "—"} kind="amostral" />
        <Stat label="Cidades distintas" value={num(data.cities)} foot={`${data.ufs} UFs · ${pct(data.municipalityCoverage, 2)} dos municípios`} kind="amostral"
          def={{ def: "Municípios com ao menos uma captura no período.", method: "Cobertura limitada às cidades onde há colaboradores; não representa o país." }} />
        <Stat label="Aguardando anotação" value={num(data.toAnnotate)} foot="página com 'Patrocinado' sem anúncio reconhecido" kind="operacional" />
        <Stat label="Custo de fornecedor" value="R$ 0" foot="custo = tempo das pessoas" kind="operacional" />
      </div>
      <div className="grid g3" style={{ alignItems: "start" }}>
        <Card title="Capturas por colaborador">
          {data.collectors.length ? <BarList items={data.collectors} value={(r) => r.n} label={(r) => r.name} format={(v) => num(v)} /> : <Empty>Nenhuma captura no período.</Empty>}
        </Card>
        <div style={{ gridColumn: "span 2" }}>
          <Card flush title="Capturas recentes" sub="clique para ver evidências">
            <Table id="assisted-runs" rows={data.runs} maxHeight={520} onRow={(r) => setOpen(r.id)} empty="Nenhuma captura ainda. Instale a extensão ou envie uma captura manual." cols={[
              { key: "observed_at", label: "Observado", render: (r) => <>{dt(r.observed_at)}{r.is_demo ? <span className="faint"> (demo)</span> : null}</> },
              { key: "term", label: "Termo" },
              { key: "requested_location", label: "Cidade (declarada)", render: (r) => r.requested_location?.split(" (")[0] },
              { key: "observed_location", label: "Google indicou", hidden: true, render: (r) => r.observed_location || "—" },
              { key: "device", label: "Disp.", render: (r) => r.device === "mobile" ? "celular" : "desktop" },
              { key: "source", label: "Origem", hidden: true, render: (r) => r.source === "extensao" ? "extensão" : "envio manual" },
              { key: "collector", label: "Colaborador" },
              { key: "competitor_count", label: "Terceiros", num: true },
              { key: "review_status", label: "Situação", render: (r) => r.status === "failed" ? <Badge tone="crit">falhou</Badge> : <Badge tone={REVIEW[r.review_status]?.[1]}>{REVIEW[r.review_status]?.[0] || r.review_status || "—"}</Badge> },
              { key: "acao", label: "", render: (r) => canEdit(user) && r.status === "done" ? <Button size="sm" tone={r.review_status === "anotar" ? "primary" : "ghost"} icon={<PencilLine size={14} />} onClick={(e: any) => { e.stopPropagation(); setAnnotate(r.id); }}>Anotar</Button> : null },
            ]} />
          </Card>
        </div>
      </div>
      {open && <RunDrawer id={open} onClose={() => setOpen(null)} />}
      {annotate && <AnnotateModal runId={annotate} onClose={() => setAnnotate(null)} onDone={() => { setAnnotate(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- Editor de anúncios observados
type AdRow = { block: string; position: number; domain: string; title: string; description: string; displayUrl: string };
const emptyAd = (i: number): AdRow => ({ block: "top", position: i, domain: "", title: "", description: "", displayUrl: "" });
function AdsEditor({ ads, onChange }: { ads: AdRow[]; onChange: (a: AdRow[]) => void }) {
  const set = (i: number, k: keyof AdRow, v: any) => onChange(ads.map((a, j) => (j === i ? { ...a, [k]: v } : a)));
  return (
    <div className="stack">
      {ads.map((a, i) => (
        <div key={i} className="card" style={{ padding: 10 }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <select className="input sm" value={a.block} onChange={(e) => set(i, "block", e.target.value)}><option value="top">Bloco superior</option><option value="bottom">Bloco inferior</option></select>
            <input className="input sm" type="number" min={1} style={{ width: 70 }} value={a.position} onChange={(e) => set(i, "position", Number(e.target.value))} title="Posição entre os patrocinados" />
            <input className="input sm" style={{ flex: 1, minWidth: 180 }} placeholder="Domínio exibido (ex.: concorrente.com.br)" value={a.domain} onChange={(e) => set(i, "domain", e.target.value)} />
            <Button size="sm" tone="ghost" icon={<Trash2 size={14} />} aria-label="Remover anúncio" onClick={() => onChange(ads.filter((_, j) => j !== i))} />
          </div>
          <input className="input sm" style={{ width: "100%", marginTop: 6 }} placeholder="Título do anúncio (transcreva exatamente)" value={a.title} onChange={(e) => set(i, "title", e.target.value)} />
          <input className="input sm" style={{ width: "100%", marginTop: 6 }} placeholder="Descrição" value={a.description} onChange={(e) => set(i, "description", e.target.value)} />
        </div>
      ))}
      <div><Button size="sm" icon={<Plus size={14} />} onClick={() => onChange([...ads, emptyAd(ads.length + 1)])}>Adicionar anúncio</Button></div>
    </div>
  );
}

function AnnotateModal({ runId, onClose, onDone }: { runId: number; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const { data } = useApi(`/runs/${runId}`, [runId]);
  const [ads, setAds] = useState<AdRow[]>([emptyAd(1)]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data?.ads?.length) setAds(data.ads.filter((a: any) => !a.is_own || true).map((a: any) => ({ block: a.block, position: a.position, domain: a.domain || "", title: a.title || "", description: a.description || "", displayUrl: a.display_url || "" }))); }, [data]);
  const shot = data?.evidence?.find((e: any) => e.kind === "screenshot_page");
  const save = async () => {
    setBusy(true);
    try { await api(`/capture/runs/${runId}/annotate`, { body: { ads } }); toast("Anotação registrada e captura reprocessada"); onDone(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`Anotar anúncios — captura #${runId}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" loading={busy} onClick={save}>Salvar anotação</Button></>}>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div>{shot ? <img src={`/api/evidence/${shot.id}/file`} alt="Captura original" style={{ width: "100%", border: "1px solid var(--line)", borderRadius: 8 }} /> : <Loading />}
          <p className="faint" style={{ fontSize: 12 }}>Captura original preservada (SHA-256 inalterado). A anotação é registrada como evidência separada, com autor e horário.</p></div>
        <div className="stack">
          <Note>Transcreva somente o que aparece na imagem. Inclua o anúncio da própria marca, se houver: ele define o que está "acima da marca".</Note>
          <AdsEditor ads={ads} onChange={setAds} />
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Município
function CityPicker({ value, onChange }: { value: any; onChange: (m: any) => void }) {
  const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [res, setRes] = useState<any[]>([]);
  useEffect(() => { if (dq.length >= 2) api(`/capture/municipalities?q=${encodeURIComponent(dq)}`).then(setRes).catch(() => setRes([])); else setRes([]); }, [dq]);
  if (value) return <div className="row"><b>{value.name}/{value.uf}</b><span className="faint">IBGE {value.ibge}</span><Button size="sm" tone="ghost" onClick={() => onChange(null)}>trocar</Button></div>;
  return <>
    <input className="input" placeholder="Digite o nome do município" value={q} onChange={(e) => setQ(e.target.value)} />
    {res.length > 0 && <div className="card" style={{ maxHeight: 200, overflow: "auto", marginTop: 4 }}>{res.map((x) => <div key={x.ibge} className="pop-item" onClick={() => { onChange(x); setRes([]); setQ(""); }}>{x.name}/{x.uf} <span className="faint">{x.ibge}</span></div>)}</div>}
  </>;
}

const readAs = (f: File, mode: "dataurl" | "text") => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; mode === "text" ? r.readAsText(f) : r.readAsDataURL(f); });
async function sha256Hex(f: File) {
  if (!crypto?.subtle) return undefined; // fora de contexto seguro: servidor calcula
  const h = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const localInput = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function UploadForm({ onDone }: { onDone: () => void }) {
  const { meta, toast } = useApp();
  const [img, setImg] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [htmlFile, setHtmlFile] = useState<File | null>(null);
  const [term, setTerm] = useState(""); const [city, setCity] = useState<any>(null);
  const [device, setDevice] = useState("desktop"); const [when, setWhen] = useState(localInput());
  const [ads, setAds] = useState<AdRow[]>([]);
  const [organic, setOrganic] = useState<any[]>([]); const [gloc, setGloc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [extracting, setExtracting] = useState(false);
  const [result, setResult] = useState<any>(null);
  useEffect(() => { if (!img) { setPreview(""); return; } const u = URL.createObjectURL(img); setPreview(u); return () => URL.revokeObjectURL(u); }, [img]);
  const extract = async () => {
    if (!htmlFile) return;
    setExtracting(true);
    try {
      const r = await api("/capture/extract-html", { body: { html: await readAs(htmlFile, "text") } });
      if (r.captcha) { toast("A página salva contém CAPTCHA/aviso de tráfego incomum: não use esta captura.", true); return; }
      setAds(r.ads.map((a: any) => ({ block: a.block === "bottom" ? "bottom" : "top", position: a.position, domain: a.domain || "", title: a.title || "", description: a.description || "", displayUrl: a.displayUrl || "" })));
      setOrganic(r.organic || []); setGloc(r.googleLocation || null);
      if (r.term && !term) setTerm(r.term);
      toast(`${r.ads.length} anúncio(s) extraído(s). Confira com a imagem.`);
    } catch (e: any) { toast(e.message, true); } finally { setExtracting(false); }
  };
  const submit = async () => {
    if (!img || !term || !city) return toast("Imagem, termo e município são obrigatórios", true);
    setBusy(true); setResult(null);
    try {
      const r = await api("/capture/submit", { body: {
        source: "upload", term, ibge: city.ibge, device, observedAt: new Date(when).toISOString(), ads, organic, googleLocation: gloc,
        sponsoredLabel: ads.length > 0 || undefined, screenshot: { base64: await readAs(img, "dataurl"), sha256: await sha256Hex(img) },
        html: htmlFile ? await readAs(htmlFile, "text") : null,
      } });
      setResult(r); toast("Captura registrada");
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title="Enviar captura" sub="imagem da página de resultados observada por você">
        <div className="stack lg">
          <Note>
            <b>Desktop por cidade, sem custo e sem gerar impressões:</b> Google Ads → Ferramentas → <i>Visualização e diagnóstico de anúncios</i>. Escolha local, idioma e dispositivo, faça a captura de tela e envie aqui.
            <b> Celular:</b> capture a tela do aparelho. Não clique em anúncios.
          </Note>
          <Field label="Captura de tela (PNG/JPEG)"><input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setImg(e.target.files?.[0] || null)} /></Field>
          <Field label="HTML da página (opcional)" hint="No navegador: Salvar página como → 'Somente HTML'. Permite extrair os anúncios automaticamente.">
            <div className="row"><input className="input" type="file" accept=".html,.htm,text/html" onChange={(e) => setHtmlFile(e.target.files?.[0] || null)} />
              <Button icon={<Wand2 size={14} />} disabled={!htmlFile} loading={extracting} onClick={extract}>Extrair</Button></div>
          </Field>
          <Field label="Termo pesquisado"><input className="input" list="kw-assisted" value={term} onChange={(e) => setTerm(e.target.value)} /><datalist id="kw-assisted">{meta.keywords.map((k: any) => <option key={k.id} value={k.term} />)}</datalist></Field>
          <Field label="Município onde a busca foi feita" hint="Para a ferramenta de visualização do Google Ads, informe o local escolhido nela."><CityPicker value={city} onChange={setCity} /></Field>
          <div className="grid g2">
            <Field label="Dispositivo"><Seg value={device} onChange={setDevice} options={[["desktop", "Desktop"], ["mobile", "Celular"]]} /></Field>
            <Field label="Data e hora da observação"><input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
          </div>
          <Field label={`Anúncios observados (${ads.length})`} hint="Sem anúncios anotados, a captura fica registrada como 'sem anúncios' (ou para anotar depois).">
            <AdsEditor ads={ads} onChange={setAds} />
          </Field>
          <Button tone="primary" icon={<Upload size={16} />} loading={busy} onClick={submit}>Registrar captura</Button>
        </div>
      </Card>
      <div className="stack lg">
        <Card title="Pré-visualização">{preview ? <img src={preview} alt="Pré-visualização da captura" style={{ width: "100%", borderRadius: 8, border: "1px solid var(--line)" }} /> : <Empty icon={<MonitorSmartphone />}>Selecione a imagem para conferir os anúncios.</Empty>}</Card>
        {result && <Card title="Resultado">
          <dl className="kv"><dt>Consulta</dt><dd>#{result.runId}</dd><dt>Anúncios</dt><dd>{result.ads} ({result.competitorAds} de terceiros)</dd><dt>Situação</dt><dd>{REVIEW[result.review]?.[0]}</dd></dl>
          <p className="faint">{result.message}</p>
          <div className="row"><Button onClick={onDone}>Ver capturas</Button><Button tone="ghost" onClick={() => { setResult(null); setImg(null); setAds([]); setHtmlFile(null); }}>Nova captura</Button></div>
        </Card>}
      </div>
    </div>
  );
}

function Extension() {
  const { toast } = useApp();
  const { data, reload, error } = useApi("/capture/tokens");
  const [creating, setCreating] = useState(false); const [name, setName] = useState("Meu navegador"); const [city, setCity] = useState<any>(null);
  const [created, setCreated] = useState<any>(null);
  const create = async () => {
    try { setCreated(await api("/capture/tokens", { body: { name, ibge: city?.ibge } })); setCreating(false); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const revoke = async (id: number) => { if (!confirm("Revogar este token? A extensão que o usa deixará de enviar capturas.")) return; await api(`/capture/tokens/${id}`, { method: "DELETE" }); reload(); };
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title="Extensão Atalaia Coletor" sub="Chrome e Edge (desktop)">
        <ol className="steps">
          <li>Baixe e descompacte o pacote. <Button size="sm" icon={<Download size={14} />} onClick={() => download("/capture/extension.zip")}>Baixar extensão</Button></li>
          <li>Abra <span className="mono">chrome://extensions</span> (ou <span className="mono">edge://extensions</span>), ative <b>Modo do desenvolvedor</b> e clique em <b>Carregar sem compactação</b>.</li>
          <li>Gere um token pessoal ao lado e, nas opções da extensão, informe o endereço deste portal (<span className="mono">{location.origin}</span>), o token e sua cidade.</li>
          <li>Pesquise normalmente no Google e clique no ícone da extensão → <b>Registrar captura</b>.</li>
        </ol>
        <Note>O que a extensão faz: lê a página que <b>você</b> abriu, captura a área visível, calcula o SHA-256 no navegador e envia. Não faz buscas, não rola resultados em massa e não clica em anúncios.
          Se aparecer CAPTCHA, ela recusa o envio. A plataforma não contorna esses controles.</Note>
        <Note tone="warn">Representatividade: a amostra reflete as cidades, os horários e os navegadores dos colaboradores. Use janela anônima e sem login para reduzir personalização.</Note>
      </Card>
      <Card flush title="Tokens pessoais" actions={<Button size="sm" tone="primary" icon={<KeyRound size={14} />} onClick={() => { setCreating(true); setCreated(null); }}>Gerar token</Button>}>
        {error && <ErrorBox error={error} retry={reload} />}
        {created && <div style={{ padding: 12 }}><Note tone="good"><b>Copie agora:</b> o token não será exibido novamente.<div className="row" style={{ marginTop: 6 }}><code className="mono" style={{ wordBreak: "break-all" }}>{created.token}</code>
          <Button size="sm" icon={<Copy size={14} />} onClick={() => { navigator.clipboard?.writeText(created.token); toast("Token copiado"); }}>Copiar</Button></div></Note></div>}
        <Table id="tokens" rows={data || []} empty="Nenhum token gerado." cols={[
          { key: "name", label: "Nome" }, { key: "user_name", label: "Usuário" }, { key: "prefix", label: "Início", render: (r) => <span className="mono">{r.prefix}…</span> },
          { key: "city", label: "Cidade padrão", render: (r) => r.city ? `${r.city}/${r.uf}` : "—" },
          { key: "last_used_at", label: "Último uso", render: (r) => dt(r.last_used_at) },
          { key: "revoked_at", label: "Situação", render: (r) => r.revoked_at ? <Badge>revogado</Badge> : <Badge tone="good">ativo</Badge> },
          { key: "x", label: "", render: (r) => !r.revoked_at ? <Button size="sm" tone="ghost" onClick={() => revoke(r.id)}>Revogar</Button> : null },
        ]} />
      </Card>
      {creating && <Modal title="Gerar token pessoal" onClose={() => setCreating(false)} footer={<><Button onClick={() => setCreating(false)}>Cancelar</Button><Button tone="primary" onClick={create}>Gerar</Button></>}>
        <div className="stack lg">
          <Field label="Nome (para identificar o navegador)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Cidade padrão (opcional)"><CityPicker value={city} onChange={setCity} /></Field>
          <Note>O token só permite enviar capturas e ler o roteiro do dia. Ele não dá acesso ao portal e pode ser revogado a qualquer momento.</Note>
        </div>
      </Modal>}
    </div>
  );
}

function Capacity() {
  const [o, setO] = useState({ collaborators: 20, capturesPerDay: 20, secondsPerCapture: 45, workdaysPerMonth: 21 });
  const [r, setR] = useState<any>(null);
  const { data: paid } = useApi("/sizing/scenarios?keywords=10&provider=dataforseo");
  useEffect(() => { api("/capture/capacity", { body: o }).then(setR).catch(() => {}); }, [o]);
  const f = (k: keyof typeof o, label: string) => <Field label={label}><input className="input" type="number" min={0} value={o[k]} onChange={(e) => setO({ ...o, [k]: Number(e.target.value) })} /></Field>;
  const eco = paid?.presets?.find((p: any) => /Econ/.test(p.name || p.label));
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <Card title="Parâmetros">
        <div className="grid g2">{f("collaborators", "Colaboradores (em cidades diferentes)")}{f("capturesPerDay", "Capturas por pessoa/dia")}{f("secondsPerCapture", "Segundos por captura")}{f("workdaysPerMonth", "Dias úteis/mês")}</div>
      </Card>
      <Card title="Resultado estimado">
        {!r ? <Loading /> : <div className="stack lg">
          <div className="grid g3">
            <Stat label="Capturas/mês" value={num(r.capturesPerMonth)} kind="estimativa" />
            <Stat label="Horas de equipe/mês" value={num(r.peopleHoursPerMonth, 1)} foot={`${num(r.minutesPerPersonPerDay, 1)} min por pessoa/dia`} kind="estimativa" />
            <Stat label="Custo de fornecedor" value="R$ 0" kind="estimativa" />
          </div>
          <ul className="bullets">{r.notes.map((n: string) => <li key={n}>{n}</li>)}</ul>
          {eco && <Note>Para comparação, o cenário pago mais barato (Econômico, DataForSEO) faria {num(eco.sizing?.queriesPerMonth ?? eco.queriesPerMonth)} consultas/mês 24h, em cidades escolhidas, por cerca de R$ {num(eco.sizing?.costBRL?.totalMonthly ?? eco.costBRL?.totalMonthly)}/mês.</Note>}
        </div>}
      </Card>
    </div>
  );
}
