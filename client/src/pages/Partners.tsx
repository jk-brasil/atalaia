import { useState } from "react";
import { Plus, Pencil } from "lucide-react";
import { api, useApi, useApp, useFilters, dt, num, canEdit } from "../lib";
import { Card, Badge, Table, Loading, Button, Note, Drawer, Field, MultiSelect, Seg } from "../ui";
import { PS_TONE } from "./Intelligence";

export default function Partners() {
  const { meta, user } = useApp();
  const { data, loading, reload } = useApi<any[]>("/partners");
  const { query } = useFilters();
  const { data: occ, reload: reloadOcc } = useApi(`/analytics/explore${query}${query ? "&" : "?"}all=1&limit=200`, [query]);
  const [edit, setEdit] = useState<any>(null);
  const partnerRows = (occ?.rows || []).filter((r: any) => !["proprio", "sem_autorizacao", "irrelevante"].includes(r.partner_status));
  return (
    <>
      <div className="page-head">
        <div><h1>Canais e parceiros</h1><p>Regras por canal (domínios, produtos, territórios, palavras permitidas e restritas, posicionamento, vigência). As ocorrências são classificadas automaticamente e podem ser revisadas manualmente; cada alteração de regra é versionada e reclassifica os últimos 30 dias.</p></div>
        {canEdit(user) && <Button tone="primary" icon={<Plus size={16} />} onClick={() => setEdit({})}>Novo parceiro</Button>}
      </div>
      <div className="stack lg">
        <Card flush title="Parceiros cadastrados">{loading && !data ? <Loading /> : <Table rows={data || []} onRow={(r) => canEdit(user) && setEdit(r)} empty="Nenhum parceiro cadastrado." cols={[
          { key: "name", label: "Parceiro", render: (r) => <b>{r.name}</b> }, { key: "kind", label: "Tipo" },
          { key: "domains", label: "Domínios", render: (r) => r.domains.join(", ") },
          { key: "products", label: "Produtos", render: (r) => r.products.join(", ") || "todos" },
          { key: "territories", label: "Territórios", render: (r) => r.territories.join(", ") || "Brasil" },
          { key: "restricted_keywords", label: "Termos restritos", render: (r) => r.restricted_keywords.join(", ") || "—" },
          { key: "valid", label: "Vigência", render: (r) => `${r.valid_from || "—"} a ${r.valid_to || "—"}` },
          { key: "status", label: "Status", render: (r) => <Badge tone={r.status === "ativo" ? "good" : ""}>{r.status}</Badge> },
          { key: "occ", label: "Ocorr. 30d", num: true, render: (r) => num(r.occurrences?.n || 0) },
          { key: "viol", label: "Violações 30d", num: true, render: (r) => r.occurrences?.violations ? <b style={{ color: "var(--crit)" }}>{r.occurrences.violations}</b> : 0 },
        ]} />}</Card>
        <Card flush title="Ocorrências de parceiros" sub="classificação automática com revisão manual">
          <Table id="partner-occ" rows={partnerRows} maxHeight={520} empty="Nenhuma ocorrência de parceiro no período." cols={[
            { key: "observed_at", label: "Observado", render: (r: any) => dt(r.observed_at, r.tz) }, { key: "advertiser", label: "Parceiro" }, { key: "term", label: "Termo" },
            { key: "municipality", label: "Local", render: (r: any) => `${r.municipality}/${r.uf}` }, { key: "position", label: "Pos.", num: true },
            { key: "partner_status", label: "Classificação", render: (r: any) => canEdit(user) ? <select className="input sm" value={r.partner_status} onChange={async (e) => { await api(`/ads/${r.id}/partner-status`, { method: "PUT", body: { status: e.target.value } }); reloadOcc(); }}>{Object.entries(meta.partnerStatus).map(([k, v]: any) => <option key={k} value={k}>{v.label}</option>)}</select> : <Badge tone={PS_TONE[r.partner_status]}>{meta.partnerStatus[r.partner_status]?.label}</Badge> },
          ]} />
        </Card>
      </div>
      {edit && <PartnerEditor p={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); reloadOcc(); }} />}
    </>
  );
}

function PartnerEditor({ p, onClose, onSaved }: any) {
  const { meta, toast } = useApp();
  const { data: advs } = useApi<any[]>("/advertisers");
  const [f, setF] = useState<any>({ name: p.name || "", advertiser_id: p.advertiser_id || "", kind: p.kind || "canal", domains: (p.domains || []).join(", "), products: p.products || [], territories: p.territories || [], allowed_keywords: (p.allowed_keywords || []).join("\n"), restricted_keywords: (p.restricted_keywords || []).join("\n"), may_be_above_brand: !!p.may_be_above_brand, max_position: p.max_position || "", valid_from: p.valid_from || "", valid_to: p.valid_to || "", documents: (p.documents || []).join("\n"), exceptions: p.exceptions || "", status: p.status || "ativo" });
  const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  const save = async () => {
    const body = { ...f, advertiser_id: f.advertiser_id ? Number(f.advertiser_id) : null, domains: lines(f.domains), allowed_keywords: lines(f.allowed_keywords), restricted_keywords: lines(f.restricted_keywords), documents: lines(f.documents), max_position: f.max_position ? Number(f.max_position) : null };
    const r = p.id ? await api(`/partners/${p.id}`, { method: "PUT", body }) : await api("/partners", { body });
    toast(`Regras salvas; ${r.reclassified ?? 0} ocorrência(s) reclassificada(s)`); onSaved();
  };
  return (
    <Drawer wide title={p.id ? `Editar ${p.name}` : "Novo parceiro"} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" disabled={!f.name} onClick={save}>Salvar</Button></>}>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack lg">
          <Field label="Nome"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Anunciante vinculado"><select className="input" value={f.advertiser_id} onChange={(e) => setF({ ...f, advertiser_id: e.target.value })}><option value="">—</option>{(advs || []).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.primary_domain})</option>)}</select></Field>
          <Field label="Tipo"><Seg value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[["canal", "Canal"], ["revenda", "Revenda"], ["afiliado", "Afiliado"], ["agencia", "Agência"]]} /></Field>
          <Field label="Domínios autorizados (vírgula)"><input className="input" value={f.domains} onChange={(e) => setF({ ...f, domains: e.target.value })} /></Field>
          <Field label="Produtos autorizados"><MultiSelect label="Todos" options={meta.products.map((x: any) => ({ value: x.name, label: x.name }))} value={f.products} onChange={(v) => setF({ ...f, products: v })} /></Field>
          <Field label="Territórios autorizados"><MultiSelect label="Todo o Brasil" searchable options={meta.states.map((s: any) => ({ value: s.uf, label: `${s.uf} — ${s.name}` }))} value={f.territories} onChange={(v) => setF({ ...f, territories: v })} /></Field>
          <div className="grid g2">
            <Field label="Vigência — início"><input className="input" type="date" value={f.valid_from} onChange={(e) => setF({ ...f, valid_from: e.target.value })} /></Field>
            <Field label="Vigência — fim"><input className="input" type="date" value={f.valid_to} onChange={(e) => setF({ ...f, valid_to: e.target.value })} /></Field>
          </div>
        </div>
        <div className="stack lg">
          <Field label="Palavras permitidas (uma por linha; vazio = todas exceto restritas)"><textarea className="textarea" rows={4} value={f.allowed_keywords} onChange={(e) => setF({ ...f, allowed_keywords: e.target.value })} /></Field>
          <Field label="Palavras restritas"><textarea className="textarea" rows={4} value={f.restricted_keywords} onChange={(e) => setF({ ...f, restricted_keywords: e.target.value })} /></Field>
          <div className="row"><label className="check"><input type="checkbox" checked={f.may_be_above_brand} onChange={(e) => setF({ ...f, may_be_above_brand: e.target.checked })} />Pode aparecer acima da marca</label>
            <Field label="Posição mínima permitida"><input className="input sm" type="number" value={f.max_position} onChange={(e) => setF({ ...f, max_position: e.target.value })} style={{ width: 80 }} /></Field></div>
          <Field label="Documentos (um por linha)"><textarea className="textarea" rows={2} value={f.documents} onChange={(e) => setF({ ...f, documents: e.target.value })} /></Field>
          <Field label="Exceções"><textarea className="textarea" rows={2} value={f.exceptions} onChange={(e) => setF({ ...f, exceptions: e.target.value })} /></Field>
          <Field label="Status"><Seg value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[["ativo", "Ativo"], ["suspenso", "Suspenso"], ["encerrado", "Encerrado"]]} /></Field>
        </div>
      </div>
      {p.history?.length > 0 && <Card title="Histórico de alterações"><div className="timeline">{p.history.map((h: any) => <div key={h.id} className="tl-item"><span className="faint">{dt(h.at)} · {h.user || "sistema"}</span><div className="mono" style={{ fontSize: 11 }}>{h.change}</div></div>)}</div></Card>}
      <Note>A classificação automática é indicativa e pode ser revisada manualmente na lista de ocorrências.</Note>
    </Drawer>
  );
}
