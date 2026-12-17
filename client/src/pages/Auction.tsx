import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Upload } from "lucide-react";
import { api, useApi, useApp, pct, num, dateOnly, dt, canEdit } from "../lib";
import { Card, Table, Loading, ErrorBox, Note, Button, Field, Modal, Empty, ScoreBadge } from "../ui";
import { TimeChart } from "../charts";

/** Leilão — Auction Insights exportado do Google Ads (dado oficial da própria conta, sem custo). */
export function AuctionInsights() {
  const { user } = useApp();
  const nav = useNavigate();
  const { data, loading, error, reload } = useApi("/auction-insights");
  const [importing, setImporting] = useState(false);
  const trend = useMemo(() => {
    if (!data?.trend?.length) return null;
    const top = (data.competitors || []).filter((c: any) => !c.isOwn).slice(0, 4).map((c: any) => c.domain);
    const periods = [...new Set(data.trend.map((t: any) => t.period_end))] as string[];
    if (periods.length < 2) return null;
    return { keys: top, rows: periods.map((p) => ({ date: p, ...Object.fromEntries(top.map((d: string, i: number) => [`k${i}`, data.trend.find((t: any) => t.period_end === p && t.domain === d)?.overlap ?? null])) })) };
  }, [data]);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Loading />;
  return (
    <div className="stack lg">
      <Note>
        <b>Dado oficial e gratuito:</b> no Google Ads, abra <i>Insights e relatórios → Informações do leilão</i>, filtre pela <b>campanha de marca</b>, escolha o período e baixe em CSV. Para não depender de ninguém, <b>agende o envio por e-mail</b> no Google Ads para a caixa de relatórios: a plataforma lê a caixa sozinha e importa cada relatório (veja <i>Fontes automáticas</i>).
        A API do Google Ads não libera essas métricas publicamente, por isso a entrada é por arquivo ou e-mail. O relatório mostra quem disputa os mesmos leilões. Ele não mostra termo comprado nem localização.
      </Note>
      <Card flush title={data.latest ? `Concorrentes nos leilões — ${dateOnly(data.latest.period_start)} a ${dateOnly(data.latest.period_end)}` : "Concorrentes nos leilões"}
        sub={data.latest?.scope || undefined}
        actions={canEdit(user) && <Button size="sm" tone="primary" icon={<Upload size={14} />} onClick={() => setImporting(true)}>Importar CSV</Button>}>
        {!data.latest ? <Empty>Nenhum relatório importado ainda.</Empty> :
          <Table id="auction" rows={data.competitors} onRow={(r) => r.advertiserId && nav(`/anunciantes/${r.advertiserId}`)} cols={[
            { key: "domain", label: "Domínio", render: (r) => r.isOwn ? <b>Você (conta da marca)</b> : r.domain },
            { key: "advertiser", label: "Anunciante na plataforma", render: (r) => r.isOwn ? "—" : r.advertiser ? <span className="row">{r.advertiser}<ScoreBadge score={r.score} level={r.scoreLevel} /></span> : <span className="faint">não observado na SERP</span> },
            { key: "impressionShare", label: "Parcela de impressões", num: true, render: (r) => r.impressionShare === null && r.belowThreshold ? "< 10%" : pct(r.impressionShare) },
            { key: "overlapRate", label: "Sobreposição", num: true, render: (r) => pct(r.overlapRate) },
            { key: "positionAboveRate", label: "Posição acima da marca", num: true, render: (r) => pct(r.positionAboveRate) },
            { key: "topOfPageRate", label: "Topo da página", num: true, render: (r) => pct(r.topOfPageRate) },
            { key: "absTopRate", label: "Topo absoluto", num: true, hidden: true, render: (r) => pct(r.absTopRate) },
            { key: "outrankingShare", label: "Parcela de superação", num: true, hidden: true, render: (r) => pct(r.outrankingShare) },
            { key: "observedAds", label: "Anúncios observados no período", num: true, render: (r) => r.isOwn ? "—" : num(r.observedAds) },
          ]} />}
      </Card>
      {trend && <Card title="Taxa de sobreposição por período" sub="principais concorrentes, % dos leilões da marca em que também apareceram">
        <TimeChart data={trend.rows} keys={trend.keys.map((k: string, i: number) => ({ key: `k${i}`, name: k }))} fmt={(v: number) => pct(v)} />
      </Card>}
      {data.imports.length > 0 && <Card flush title="Importações">
        <Table id="auction-imports" rows={data.imports} cols={[
          { key: "created_at", label: "Importado em", render: (r) => dt(r.created_at) }, { key: "user_name", label: "Por" }, { key: "filename", label: "Arquivo" },
          { key: "period", label: "Período", render: (r) => `${dateOnly(r.period_start)} a ${dateOnly(r.period_end)}` }, { key: "rows", label: "Linhas", num: true },
          { key: "sha256", label: "SHA-256", hidden: true, render: (r) => <span className="mono">{r.sha256.slice(0, 16)}…</span> },
        ]} />
      </Card>}
      {importing && <ImportModal onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
    </div>
  );
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [ps, setPs] = useState(""), [pe, setPe] = useState(""), [scope, setScope] = useState("Campanha de marca");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const base64 = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(file); });
      const r = await api("/auction-insights/import", { body: { base64, filename: file.name, periodStart: ps || undefined, periodEnd: pe || undefined, scope } });
      toast(`${r.rows} linhas importadas (${r.competitors} concorrentes, ${r.linked} vinculados a anunciantes)`); onDone();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Modal title="Importar Informações do leilão" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button tone="primary" loading={busy} disabled={!file} onClick={go}>Importar</Button></>}>
      <div className="stack lg">
        <Field label="Arquivo CSV exportado do Google Ads" hint="Aceita CSV (vírgula ou ponto e vírgula) e 'CSV para Excel' (UTF-16, tabulação), em português ou inglês."><input className="input" type="file" accept=".csv,.tsv,text/csv" onChange={(e) => setFile(e.target.files?.[0] || null)} /></Field>
        <Field label="Escopo do relatório" hint="Ex.: campanha de marca, grupo de anúncios institucional"><input className="input" value={scope} onChange={(e) => setScope(e.target.value)} /></Field>
        <div className="grid g2">
          <Field label="Início do período (se não estiver no arquivo)"><input className="input" type="date" value={ps} onChange={(e) => setPs(e.target.value)} /></Field>
          <Field label="Fim do período"><input className="input" type="date" value={pe} onChange={(e) => setPe(e.target.value)} /></Field>
        </div>
        <Note>O arquivo é guardado pelo SHA-256 (não pode ser importado duas vezes) e a importação fica na trilha de auditoria.</Note>
      </div>
    </Modal>
  );
}
