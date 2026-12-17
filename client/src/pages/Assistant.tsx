import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Send, Bot, Cpu } from "lucide-react";
import { api, useApp } from "../lib";
import { Button, Markdown, Badge, Note, Card } from "../ui";

const EXAMPLES = [
  "Quais concorrentes mais cresceram nos últimos 30 dias?", "Quais termos geram maior impacto financeiro?", "Onde a marca está mais vulnerável?",
  "Qual foi a economia gerada pelas notificações?", "Quais anunciantes são reincidentes?", "Quais acordos podem ter sido descumpridos?",
  "Quais anunciantes pertencem ao mesmo grupo?", "Quais ações devem ser priorizadas hoje?",
];
const REF_PATH: Record<string, (id: any) => string> = { anunciante: (id) => `/anunciantes/${id}`, caso: (id) => `/casos?id=${id}`, comunicacao: (id) => `/aprovacoes?id=${id}`, evidencia: (id) => `/evidencias?id=${id}`, anuncio: () => `/inteligencia`, acordo: () => `/acordos`, painel: () => `/`, palavra: () => `/palavras-chave`, local: () => `/inteligencia`, financeiro: () => `/financeiro`, relacionamento: () => `/anunciantes` };

type Msg = { role: "user" | "assistant"; content: string; refs?: any[]; engine?: string; tools?: any[]; cached?: boolean };
export default function Assistant() {
  const { meta } = useApp();
  const nav = useNavigate();
  const [msgs, setMsgs] = useState<Msg[]>(() => { try { return JSON.parse(sessionStorage.getItem("atl:chat") || "[]"); } catch { return []; } });
  const [q, setQ] = useState(""); const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { sessionStorage.setItem("atl:chat", JSON.stringify(msgs.slice(-30))); end.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);
  const send = async (text = q) => {
    if (!text.trim() || busy) return;
    const history = msgs.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: "user", content: text }]); setQ(""); setBusy(true);
    try { const r = await api("/assistant", { body: { question: text, history } }); setMsgs((m) => [...m, { role: "assistant", content: r.answer, refs: r.references, engine: r.engine, tools: r.toolCalls, cached: r.cached }]); }
    catch (e: any) { setMsgs((m) => [...m, { role: "assistant", content: `Não foi possível responder: ${e.message}` }]); }
    finally { setBusy(false); }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Assistente de IA</h1><p>Perguntas em linguagem natural respondidas exclusivamente com dados da plataforma, sempre com referências internas. Conteúdo de anúncios e sites é tratado como dado não confiável.</p></div>
        <div className="row"><Badge tone={meta.ai.available ? "good" : "warn"}><Cpu size={12} />{meta.ai.available ? `Claude (${meta.ai.model})` : "Motor determinístico"}</Badge>{msgs.length > 0 && <Button size="sm" tone="ghost" onClick={() => setMsgs([])}>Nova conversa</Button>}</div>
      </div>
      {!meta.ai.available && <Note>{!meta.ai.configured ? "ANTHROPIC_API_KEY não configurada." : !meta.ai.enabled ? "IA desativada nas configurações." : "Orçamento mensal de IA atingido."} O assistente opera em modo determinístico: identifica a intenção da pergunta e consulta as mesmas ferramentas analíticas, sem modelo de linguagem.</Note>}
      <div className="chat" style={{ marginTop: 14, paddingBottom: 90 }}>
        {!msgs.length && <Card title="Sugestões"><div className="row">{EXAMPLES.map((e) => <span key={e} className="chip" onClick={() => send(e)}>{e}</span>)}</div></Card>}
        {msgs.map((m, i) => m.role === "user" ? <div key={i} className="msg user">{m.content}</div> : (
          <div key={i} className="msg bot">
            <div className="row faint" style={{ fontSize: 11.5, marginBottom: 6 }}><Bot size={14} />{m.engine === "claude" ? "Claude" : m.engine === "deterministico" ? "Motor determinístico" : "Assistente"}{m.cached && " · resposta em cache"}{m.tools?.length ? ` · ${m.tools.length} consulta(s) a ferramentas: ${m.tools.map((t: any) => t.tool).join(", ")}` : ""}</div>
            <Markdown text={m.content} />
            {m.refs && m.refs.length > 0 && <div className="row" style={{ marginTop: 8, gap: 4 }}><span className="faint" style={{ fontSize: 12 }}>Referências:</span>{m.refs.slice(0, 16).map((r: any, k: number) => <span key={k} className="chip" onClick={() => nav((REF_PATH[r.type] || (() => "/"))(r.id))}>[{r.type} #{r.id}] {r.label}</span>)}</div>}
          </div>))}
        {busy && <div className="msg bot"><span className="spin" /> Consultando dados…</div>}
        <div ref={end} />
      </div>
      <div style={{ position: "sticky", bottom: 12 }}>
        <div className="card row nowrap" style={{ padding: 8, boxShadow: "var(--shadow-lg)" }}>
          <textarea className="textarea" rows={1} style={{ border: 0, resize: "none", flex: 1 }} placeholder="Pergunte sobre anunciantes, termos, regiões, impacto financeiro, casos…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} aria-label="Pergunta" />
          <Button tone="primary" icon={<Send size={16} />} loading={busy} onClick={() => send()}>Enviar</Button>
        </div>
      </div>
    </>
  );
}
