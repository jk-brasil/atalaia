import fs from "node:fs";
import path from "node:path";
import nodemailer from "nodemailer";
import { DATA_DIR, all, get, insert, update, J } from "./db.ts";
import { nowIso, getSetting, setSetting, freeMode } from "./util.ts";

// ------------------------------------------------------------------ E-mail
let transport: any = null;
export function deliveryMode(): "smtp" | "outbox" | "indisponivel" {
  if (process.env.SMTP_URL && process.env.DELIVERY_MODE !== "outbox") return "smtp";
  if (process.env.DELIVERY_MODE === "outbox" || !process.env.SMTP_URL) return "outbox";
  return "indisponivel";
}
export async function sendMail(msg: { to: string[]; cc?: string[]; subject: string; text: string; html?: string; attachments?: { filename: string; path?: string; content?: Buffer }[] }) {
  const mode = deliveryMode();
  if (mode === "smtp") {
    transport ||= nodemailer.createTransport(process.env.SMTP_URL!);
    const info = await transport.sendMail({ from: process.env.SMTP_FROM || "noreply@localhost", ...msg });
    return { mode, messageId: info.messageId, accepted: info.accepted, rejected: info.rejected };
  }
  // Modo caixa de saída: grava .eml para inspeção. Nunca é tratado como envio real.
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info: any = await t.sendMail({ from: process.env.SMTP_FROM || "noreply@localhost", ...msg });
  const dir = path.join(DATA_DIR, "outbox");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.eml`);
  fs.writeFileSync(file, info.message);
  return { mode, messageId: info.messageId, file: path.relative(DATA_DIR, file), accepted: [], rejected: [] };
}

export const EMAIL_RE = /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i;

// ------------------------------------------------------------------ Alertas internos
const SEV_ORDER = ["baixa", "media", "alta", "critica"];
export const ALERT_TYPES: Record<string, string> = {
  novo_anunciante: "Novo anunciante", anunciante_critico: "Anunciante crítico", uso_marca: "Uso explícito da marca",
  representacao_indevida: "Possível representação indevida", reincidencia: "Reincidência", descumprimento_acordo: "Possível descumprimento de acordo",
  aumento_incidencia: "Aumento expressivo de incidência", aumento_impacto: "Aumento de impacto financeiro", expansao_territorial: "Expansão territorial",
  aprovacao_pendente: "Comunicação aguardando aprovação", resposta_recebida: "Resposta recebida", falha_monitoramento: "Falha de monitoramento",
  falha_integracao: "Falha de integração", limite_orcamento: "Limite de orçamento",
};

/** Cria alerta com deduplicação (por padrão, um por tipo+referência+dia) e despacha nos canais configurados. */
export function raiseAlert(a: { type: string; severity: "baixa" | "media" | "alta" | "critica"; title: string; body?: string; refType?: string; refId?: any; dedupe?: string }) {
  const key = a.dedupe || `${a.type}:${a.refType}:${a.refId}:${nowIso().slice(0, 10)}`;
  if (get("SELECT 1 FROM alerts WHERE dedupe_key=?", [key])) return null;
  const id = insert("alerts", { type: a.type, severity: a.severity, title: a.title, body: a.body || "", ref_type: a.refType, ref_id: a.refId != null ? String(a.refId) : null, dedupe_key: key, created_at: nowIso() });
  dispatch(id).catch(() => {});
  return id;
}

async function dispatch(alertId: number) {
  const al = get<any>("SELECT * FROM alerts WHERE id=?", [alertId]);
  const rules = all<any>("SELECT * FROM notification_rules WHERE enabled=1 AND (trigger=? OR trigger='*')", [al.type]);
  const status: Record<string, string> = { app: "ok" };
  for (const r of rules) {
    if (SEV_ORDER.indexOf(al.severity) < SEV_ORDER.indexOf(r.min_severity)) continue;
    if (r.digest_minutes > 0) { status.digest = "agrupado"; continue; } // enviado no resumo periódico
    for (const ch of J<string[]>(r.channels, [])) {
      try {
        if (ch === "email") {
          const to = J<string[]>(r.recipients, []).filter((x) => EMAIL_RE.test(x));
          if (to.length) { const res = await sendMail({ to, subject: `[Atalaia] ${al.title}`, text: `${al.title}\n\n${al.body}\n\nSeveridade: ${al.severity}` }); status.email = res.mode; }
        } else if (ch === "teams" && process.env.TEAMS_WEBHOOK_URL) {
          await postJson(process.env.TEAMS_WEBHOOK_URL, { text: `**${al.title}**\n\n${al.body}` }); status.teams = "ok";
        } else if (ch === "webhook" && process.env.ALERT_WEBHOOK_URL) {
          await postJson(process.env.ALERT_WEBHOOK_URL, { event: "alert", alert: al }); status.webhook = "ok";
        } else if (ch === "whatsapp" && freeMode()) {
          status.whatsapp = "desativado (modo sem custo)";
        } else if (ch === "whatsapp" && process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) {
          for (const to of J<string[]>(r.recipients, []).filter((x) => /^\+?\d{10,15}$/.test(x))) {
            await postJson(`https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_ID}/messages`, { messaging_product: "whatsapp", to, type: "text", text: { body: `${al.title}\n${al.body}` } }, { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` });
          }
          status.whatsapp = "ok";
        } else if (ch !== "app") status[ch] = "nao_configurado";
      } catch (e: any) { status[ch] = "falha: " + String(e.message).slice(0, 80); }
    }
  }
  update("alerts", alertId, { channels: JSON.stringify(status) });
}

async function postJson(url: string, body: any, headers: Record<string, string> = {}) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

/** Resumo periódico para regras com digest_minutes > 0. */
export async function sendDigests() {
  const rules = all<any>("SELECT * FROM notification_rules WHERE enabled=1 AND digest_minutes>0");
  for (const r of rules) {
    const since = new Date(Date.now() - r.digest_minutes * 60000).toISOString();
    const lastKey = `digest:${r.id}`;
    const last = get<any>("SELECT value FROM settings WHERE key=?", [lastKey]);
    if (last && JSON.parse(last.value) > since) continue;
    const items = all<any>(`SELECT * FROM alerts WHERE created_at>=? ${r.trigger === "*" ? "" : "AND type=?"} ORDER BY created_at DESC`, r.trigger === "*" ? [since] : [since, r.trigger]);
    setSetting(lastKey, nowIso());
    if (!items.length) continue;
    const to = J<string[]>(r.recipients, []).filter((x) => EMAIL_RE.test(x));
    if (to.length && J<string[]>(r.channels, []).includes("email"))
      await sendMail({ to, subject: `[Atalaia] Resumo: ${items.length} alerta(s)`, text: items.map((i) => `• [${i.severity}] ${i.title}`).join("\n") }).catch(() => {});
  }
}
void getSetting;
