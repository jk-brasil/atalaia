import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { ShieldCheck, ShieldAlert, Download, Lock, Unlock, FileText, CheckCircle2, XCircle } from "lucide-react";
import { api, useApi, useApp, dt, num, download, useDebounced, qs } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Drawer, Seg, Empty } from "../ui";

export default function Evidence() {
  const { meta, user, toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const [kind, setKind] = useState(""); const [q, setQ] = useState(""); const dq = useDebounced(q);
  const [sel, setSel] = useState<number[]>([]);
  const { data, loading, reload } = useApi<any[]>(`/evidence${qs({ kind, q: dq, limit: 300 })}`, [kind, dq]);
  const open = sp.get("id") ? Number(sp.get("id")) : null;
  const [vAll, setVAll] = useState<any>(null);
  return (
    <>
      <div className="page-head">
        <div><h1>Evidências</h1><p>Repositório imutável (write-once) com hash SHA-256, encadeamento criptográfico, carimbo de tempo (quando configurado), trilha de acesso, retenção e preservação legal. Reconstruções e dados sintéticos são sempre identificados como tal.</p></div>
        <div className="row">
          {sel.length > 0 && <Button icon={<Download size={16} />} onClick={() => download(`/evidence-export?ids=${sel.join(",")}`)}>Exportar manifesto ({sel.length})</Button>}
          {user.role === "admin" && <Button icon={<ShieldCheck size={16} />} onClick={async () => { const r = await api("/evidence/verify-all", { body: {} }); setVAll(r); toast(`${r.ok} de ${r.total} íntegras`, r.ok !== r.total); }}>Verificar todas</Button>}
        </div>
      </div>
      {vAll && <Note tone={vAll.ok === vAll.total ? "good" : "crit"}>{vAll.ok === vAll.total ? `Integridade confirmada para ${num(vAll.total)} evidências (hash do arquivo e encadeamento).` : `${vAll.total - vAll.ok} evidência(s) com falha de integridade: ${vAll.failures.map((f: any) => f.uid).join(", ")}`}</Note>}
      <Card flush title={<div className="row"><input className="input sm" style={{ width: 300 }} placeholder="ID, SHA-256 ou termo" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input sm" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos os tipos</option>{Object.entries(meta.evidenceKinds).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</select></div>}>
        {loading && !data ? <Loading /> : <Table id="evidence" rows={data || []} maxHeight={680} onRow={(r) => setSp({ id: String(r.id) })} selected={(r) => r.id === open} cols={[
          { key: "sel", label: "", width: 32, render: (r) => <input type="checkbox" aria-label="Selecionar" checked={sel.includes(r.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} /> },
          { key: "uid", label: "ID", render: (r) => <span className="mono" style={{ fontSize: 12 }}>{r.uid}</span> },
          { key: "kind", label: "Tipo", render: (r) => <>{meta.evidenceKinds[r.kind] || r.kind}{r.synthetic ? <> <Badge tone="warn">sintética</Badge></> : null}</> },
          { key: "captured_at", label: "Capturada", render: (r) => dt(r.captured_at) },
          { key: "term", label: "Termo" }, { key: "municipality", label: "Local", render: (r) => r.municipality ? `${r.municipality}/${r.uf}` : "—" }, { key: "device", label: "Disp." },
          { key: "advertisers", label: "Anunciantes", className: "wrap" },
          { key: "status", label: "Status", render: (r) => <Badge tone={r.status === "completa" ? "good" : r.status === "incompleta" ? "warn" : r.status === "sintetica" ? "warn" : r.status === "expurgada" ? "" : "info"}>{r.status}</Badge> },
          { key: "tsa_status", label: "Carimbo", render: (r) => r.tsa_status || "—" },
          { key: "legal_hold", label: "Preservação", render: (r) => r.legal_hold ? <Badge tone="info"><Lock size={12} />legal</Badge> : "—" },
          { key: "sha256", label: "SHA-256", hidden: true, render: (r) => <span className="mono" style={{ fontSize: 11 }}>{r.sha256.slice(0, 16)}…</span> },
          { key: "provider", label: "Fornecedor", hidden: true },
        ]} />}
      </Card>
      {open && <EvidenceDrawer id={open} onClose={() => { sp.delete("id"); setSp(sp); }} onChanged={reload} />}
    </>
  );
}

export function EvidenceDrawer({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const { meta, user, toast } = useApp();
  const nav = useNavigate();
  const { data, loading, reload } = useApi(`/evidence/${id}`, [id]);
  const [ver, setVer] = useState<any>(null);
  const [json, setJson] = useState<string | null>(null);
  useEffect(() => { setVer(null); setJson(null); }, [id]);
  const e = data?.evidence, r = data?.run;
  const verify = async () => setVer(await api(`/evidence/${id}/verify`, { body: {} }));
  const hold = async () => { await api(`/evidence/${id}/legal-hold`, { body: { hold: !e.legal_hold } }); toast(e.legal_hold ? "Preservação legal removida" : "Evidência sob preservação legal (não será expurgada)"); reload(); onChanged?.(); };
  useEffect(() => { if (e && e.mime === "application/json" && e.status !== "expurgada") fetch(`/api/evidence/${id}/file`).then((x) => x.text()).then((t) => { try { setJson(JSON.stringify(JSON.parse(t), null, 2).slice(0, 20000)); } catch { setJson(t.slice(0, 20000)); } }); }, [e?.id]);
  return (
    <Drawer wide title={e ? <span className="row">{meta.evidenceKinds[e.kind] || e.kind}<span className="mono faint" style={{ fontSize: 12 }}>{e.uid}</span></span> : "Evidência"} onClose={onClose}
      footer={e && <>
        <Button icon={<ShieldCheck size={16} />} onClick={verify}>Verificar integridade</Button>
        {["juridico", "marketing", "admin"].includes(user.role) && <Button icon={e.legal_hold ? <Unlock size={16} /> : <Lock size={16} />} onClick={hold}>{e.legal_hold ? "Remover preservação" : "Preservação legal"}</Button>}
        {e.status !== "expurgada" && <a className="btn" href={`/api/evidence/${id}/file?download=1`}><Download size={16} />Baixar original</a>}
        {r && <Button tone="primary" icon={<FileText size={16} />} onClick={() => { const adv = data.ads.find((a: any) => !a.is_own); if (adv) download(`/reports/dossie?advertiserId=${adv.advertiser_id}&format=pdf`); }}>Dossiê PDF</Button>}
      </>}>
      {loading || !data ? <Loading /> : <div className="stack lg">
        {e.synthetic ? <Note tone="warn">Evidência <b>sintética de demonstração</b>. Não representa captura real e não pode ser usada como prova.</Note> : null}
        {e.kind === "html_render" && <Note tone="warn">Renderização do HTML original retornado pelo fornecedor — <b>não é um screenshot original do Google</b>. O HTML original está preservado separadamente.</Note>}
        {e.kind === "screenshot_ad" && <Note>Recorte aproximado do anúncio a partir da captura da página. A captura completa é a evidência primária.</Note>}
        {e.status === "incompleta" && <Note tone="warn">Captura incompleta: o original foi preservado e uma nova tentativa foi agendada.</Note>}
        {ver && <Note tone={ver.ok ? "good" : "crit"} icon={ver.ok ? <CheckCircle2 size={16} /> : <ShieldAlert size={16} />}>
          {ver.ok ? "Íntegra" : "Falha de integridade"} — arquivo: {ver.fileOk ? "hash confere" : "hash divergente"}; encadeamento: {ver.chainOk && ver.linkOk ? "válido" : "inválido"}. Verificado em {dt(ver.verifiedAt)}.{!ver.fileOk && ver.actual && <div className="mono" style={{ fontSize: 11 }}>esperado {ver.expected}<br />obtido {ver.actual}</div>}</Note>}
        {e.status === "expurgada" ? <Empty>Arquivo expurgado pela política de retenção; metadados e hash preservados.</Empty> :
          e.mime.startsWith("image/") ? <img className="evidence-img" src={`/api/evidence/${id}/file`} alt={`Evidência ${e.uid}`} /> :
          e.mime === "text/html" ? <iframe title="HTML original (isolado)" sandbox="" src={`/api/evidence/${id}/file`} style={{ width: "100%", height: 480, border: "1px solid var(--border)", borderRadius: 8, background: "#fff" }} /> :
          json !== null ? <pre className="mono" style={{ maxHeight: 360, overflow: "auto", fontSize: 11.5, background: "var(--surface-2)", padding: 12, borderRadius: 8 }}>{json}</pre> : null}
        <div className="grid g2" style={{ alignItems: "start" }}>
          <Card title="Integridade e custódia">
            <dl className="kv" style={{ gridTemplateColumns: "130px 1fr" }}>
              <dt>ID</dt><dd className="mono">{e.uid}</dd>
              <dt>SHA-256</dt><dd className="mono" style={{ fontSize: 11 }}>{e.sha256}</dd>
              <dt>Encadeamento</dt><dd className="mono" style={{ fontSize: 11 }}>{e.chain_hash}<div className="faint">anterior: {e.chain_prev?.slice(0, 24)}…</div></dd>
              <dt>Capturada em</dt><dd>{dt(e.captured_at)} (UTC {e.captured_at})</dd>
              <dt>Carimbo de tempo</dt><dd>{e.tsa_status || "não configurado"}</dd>
              <dt>Tamanho / tipo</dt><dd>{num(e.size / 1024, 1)} KB · {e.mime}</dd>
              <dt>Retenção até</dt><dd>{dt(e.retention_until)}{e.legal_hold ? " — sob preservação legal" : ""}</dd>
              <dt>Status</dt><dd>{e.status}</dd>
            </dl>
          </Card>
          {r && <Card title="Contexto da consulta">
            <dl className="kv" style={{ gridTemplateColumns: "130px 1fr" }}>
              <dt>Consulta</dt><dd>#{r.id} · {r.provider} · req. <span className="mono">{r.provider_request_id || "—"}</span></dd>
              <dt>Termo</dt><dd>{r.term}</dd>
              <dt>Local solicitado</dt><dd>{r.requested_location || `${r.municipality}/${r.uf}`}</dd>
              <dt>Local validado</dt><dd>{r.observed_location || "não informado"}</dd>
              <dt>Região</dt><dd>{r.region} · IBGE {r.ibge}</dd>
              <dt>Dispositivo</dt><dd>{r.device}</dd>
              <dt>Data/hora local</dt><dd>{dt(r.finished_at, r.tz)} ({r.tz})</dd>
              <dt>IP de saída</dt><dd>{r.egress_ip || "não fornecido pelo fornecedor"}</dd>
              <dt>Marca presente</dt><dd>{r.brand_present ? `sim, posição ${r.brand_position}` : "não"}</dd>
            </dl>
          </Card>}
        </div>
        {data.ads.length > 0 && <Card title="Anúncios nesta página" flush>
          <Table rows={data.ads} onRow={(a: any) => a.advertiser_id && nav(`/anunciantes/${a.advertiser_id}`)} cols={[
            { key: "position", label: "Pos.", num: true }, { key: "advertiser", label: "Anunciante" }, { key: "domain", label: "Domínio" },
            { key: "title", label: "Título / descrição", className: "wrap", render: (a: any) => <><b>{a.title}</b><div className="faint" style={{ fontSize: 12 }}>{a.description}</div><div className="faint mono" style={{ fontSize: 11 }}>{a.target_url}</div></> },
            { key: "explicit_brand_use", label: "Uso da marca", render: (a: any) => a.explicit_brand_use ? <Badge tone="warn">sim</Badge> : "não" },
            { key: "partner_status", label: "Status", render: (a: any) => meta.partnerStatus[a.partner_status]?.label || a.partner_status },
          ]} />
        </Card>}
        {data.related.length > 0 && <Card title="Evidências relacionadas"><div className="row">{data.related.map((x: any) => <a key={x.id} className="chip" onClick={() => nav(`/evidencias?id=${x.id}`)}>{meta.evidenceKinds[x.kind] || x.kind}</a>)}</div></Card>}
        <Card title="Trilha de acesso" flush><Table rows={data.access.map((x: any, i: number) => ({ ...x, id: i }))} cols={[{ key: "at", label: "Quando", render: (x: any) => dt(x.at) }, { key: "user_name", label: "Usuário" }, { key: "action", label: "Ação" }]} /></Card>
        <p className="faint" style={{ fontSize: 12 }}>A exibição de um anúncio para uma consulta não comprova a contratação da palavra-chave pelo anunciante (o Google pode exibir anúncios por correspondência ampla).</p>
      </div>}
    </Drawer>
  );
}
