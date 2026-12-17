/**
 * Ingestão automática do relatório "Informações do leilão" (Auction Insights) agendado por e-mail no Google Ads.
 * O Google Ads envia o relatório agendado para uma caixa dedicada; esta rotina lê a caixa por IMAP, aceita apenas
 * remetentes configurados (padrão ads-noreply@google.com) e importa anexos CSV/TSV/XLSX/ZIP/GZ — ou baixa o arquivo
 * de links https restritos a domínios do Google. O conteúdo do e-mail é tratado como NÃO CONFIÁVEL: nada nele é
 * executado nem seguido fora da lista de domínios, e nenhuma instrução do texto é interpretada.
 */
import zlib from "node:zlib";
import { unzipSync } from "fflate";
import ExcelJS from "exceljs";
import { simpleParser, type ParsedMail } from "mailparser";
import { get, run } from "./db.ts";
import { getSetting, nowIso } from "./util.ts";
import { importAuctionInsights } from "./auction.ts";

type Fetch = typeof fetch;
const AUTOMATION_USER = { id: null as any, name: "Automação (caixa de relatórios)" };
const MAX_BYTES = 20 * 1024 * 1024;
const DATA_EXT = /\.(csv|tsv|txt|xlsx|zip|gz)$/i;

export const mailboxConfigured = () => !!(process.env.IMAP_HOST && process.env.IMAP_USER && process.env.IMAP_PASSWORD);
export const mailboxMissing = () => ["IMAP_HOST", "IMAP_USER", "IMAP_PASSWORD"].filter((k) => !process.env[k]);

/** Hosts de onde é permitido baixar o relatório (somente https). */
export function allowedDownload(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const h = u.hostname.toLowerCase();
    return h === "ads.google.com" || h === "storage.googleapis.com" || h.endsWith(".googleusercontent.com") || (h.endsWith(".google.com") && h !== "google.com");
  } catch { return false; }
}

async function xlsxToTsv(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("Planilha vazia");
  const lines: string[] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = (row.values as any[]).slice(1).map((v) => {
      if (v == null) return "";
      if (typeof v === "object") return v.text ?? v.result ?? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v.richText?.map((r: any) => r.text).join("") ?? ""));
      return String(v);
    });
    lines.push(vals.map((x) => String(x).replace(/[\t\r\n]+/g, " ")).join("\t"));
  });
  return lines.join("\n");
}

/** Normaliza um arquivo recebido (CSV/TSV/XLSX/ZIP/GZ) em arquivos de relatório importáveis. */
export async function unpackReport(name: string, buf: Buffer, depth = 0): Promise<{ name: string; base64?: string; text?: string }[]> {
  if (buf.length > MAX_BYTES) throw new Error("Arquivo acima do limite de 20 MB");
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b, isGz = buf[0] === 0x1f && buf[1] === 0x8b;
  if (isZip && /\.xlsx$/i.test(name)) return [{ name, text: await xlsxToTsv(buf) }];
  if (isZip && depth < 2) {
    const files = unzipSync(new Uint8Array(buf));
    const out: { name: string; base64?: string; text?: string }[] = [];
    for (const [n, data] of Object.entries(files)) if (DATA_EXT.test(n) && !/\.zip$/i.test(n)) out.push(...await unpackReport(n, Buffer.from(data), depth + 1));
    return out;
  }
  if (isGz && depth < 2) return unpackReport(name.replace(/\.gz$/i, ""), zlib.gunzipSync(buf, { maxOutputLength: MAX_BYTES }), depth + 1);
  const head = buf.subarray(0, 400).toString("utf8").toLowerCase();
  if (head.includes("<html") || head.includes("<!doctype")) throw new Error("O link devolveu uma página HTML (provável exigência de login). Configure o agendamento para enviar o relatório como anexo CSV.");
  return [{ name, base64: buf.toString("base64") }];
}

function linksOf(mail: ParsedMail) {
  const src = `${mail.html || ""}\n${mail.text || ""}`;
  const urls = new Set<string>();
  for (const m of src.matchAll(/https:\/\/[^\s"'<>]+/g)) urls.add(m[0].replace(/&amp;/g, "&").replace(/[).,;]+$/, ""));
  return [...urls];
}

async function download(url: string, f: Fetch) {
  const r = await f(url, { redirect: "manual", headers: { "user-agent": "Atalaia-report-ingest/1.0" } });
  if (r.status >= 300 && r.status < 400) {
    const loc = r.headers.get("location");
    if (!loc || !allowedDownload(new URL(loc, url).toString())) throw new Error("Redirecionamento para domínio não permitido");
    return download(new URL(loc, url).toString(), f);
  }
  if (!r.ok) throw new Error(`Download HTTP ${r.status}`);
  const len = Number(r.headers.get("content-length") || 0);
  if (len > MAX_BYTES) throw new Error("Arquivo acima do limite de 20 MB");
  const buf = Buffer.from(await r.arrayBuffer());
  const cd = r.headers.get("content-disposition") || "";
  const name = /filename="?([^";]+)/i.exec(cd)?.[1] || new URL(url).pathname.split("/").pop() || "relatorio.csv";
  return { name, buf };
}

const looksLikeAuction = (name: string, subject: string) => /leil|auction/i.test(`${name} ${subject}`);

/** Processa uma mensagem bruta (RFC 822). Idempotente por Message-ID. */
export async function processMessage(raw: Buffer, o: { fetchImpl?: Fetch } = {}) {
  const mail = await simpleParser(raw);
  const messageId = mail.messageId || `sem-id:${mail.date?.toISOString()}:${mail.subject}`;
  if (get("SELECT 1 FROM mail_messages WHERE message_id=?", [messageId])) return { messageId, status: "ja_processado", detail: null as any };
  const sender = (mail.from?.value?.[0]?.address || "").toLowerCase();
  const subject = (mail.subject || "").slice(0, 300);
  const allowed = (getSetting("automation").mailbox.senders as string[]).map((s) => s.toLowerCase());
  const record = (status: string, detail: any) => {
    run("INSERT OR REPLACE INTO mail_messages (message_id, received_at, sender, subject, status, detail, processed_at) VALUES (?,?,?,?,?,?,?)",
      [messageId, mail.date?.toISOString() || null, sender, subject, status, JSON.stringify(detail).slice(0, 4000), nowIso()]);
    return { messageId, status, detail };
  };
  // Remetente é verificado pelo cabeçalho From; exigimos também SPF/DKIM aprovados quando o servidor informa Authentication-Results.
  const authRes = String(mail.headers.get("authentication-results") || "");
  if (!allowed.includes(sender)) return record("ignorado_remetente", { sender });
  if (authRes && /dkim=fail|spf=fail|dmarc=fail/i.test(authRes)) return record("rejeitado_autenticacao", { authRes: authRes.slice(0, 300) });

  const files: { name: string; buf: Buffer }[] = [];
  for (const a of mail.attachments || []) if (DATA_EXT.test(a.filename || "") || /csv|excel|spreadsheet|zip|gzip/i.test(a.contentType)) files.push({ name: a.filename || "anexo.csv", buf: a.content });
  const errors: string[] = [];
  if (!files.length) {
    const links = linksOf(mail).filter(allowedDownload).filter((u) => /download|report|relat|export|file/i.test(u)).slice(0, 3);
    for (const u of links) { try { files.push(await download(u, o.fetchImpl || fetch)); break; } catch (e: any) { errors.push(e.message); } }
  }
  if (!files.length) return record("sem_arquivo", { errors });

  const imported: any[] = [];
  for (const fl of files) {
    try {
      for (const rep of await unpackReport(fl.name, fl.buf)) {
        if (!looksLikeAuction(rep.name, subject) && !looksLikeAuction("", (rep.text || Buffer.from(rep.base64 || "", "base64").toString("utf8")).slice(0, 2000))) { errors.push(`${rep.name}: não parece um relatório de leilão`); continue; }
        try { imported.push(importAuctionInsights(AUTOMATION_USER, { ...rep, filename: rep.name, scope: `E-mail agendado: ${subject}` })); }
        catch (e: any) { errors.push(`${rep.name}: ${e.message}`); }
      }
    } catch (e: any) { errors.push(`${fl.name}: ${e.message}`); }
  }
  return record(imported.length ? "importado" : errors.some((e) => /já foi importado/.test(e)) ? "duplicado" : "erro", { imported, errors });
}

/** Lê mensagens novas da caixa via IMAP (somente leitura de remetentes permitidos). */
export async function pollMailbox(o: { sinceDays?: number } = {}) {
  if (!mailboxConfigured()) throw new Error(`Caixa de relatórios não configurada: faltam ${mailboxMissing().join(", ")}`);
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: process.env.IMAP_HOST!, port: Number(process.env.IMAP_PORT || 993), secure: process.env.IMAP_SECURE !== "false",
    auth: { user: process.env.IMAP_USER!, pass: process.env.IMAP_PASSWORD! }, logger: false,
  });
  const cfg = getSetting("automation").mailbox;
  const results: any[] = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock(process.env.IMAP_FOLDER || cfg.folder || "INBOX");
    try {
      const since = new Date(Date.now() - (o.sinceDays || 14) * 86400000);
      for (const sender of cfg.senders as string[]) {
        const uids = (await client.search({ from: sender, since }, { uid: true })) || [];
        for (const uid of uids.slice(-50)) {
          const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (msg && msg.source) results.push(await processMessage(msg.source));
        }
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return { checked: results.length, imported: results.filter((r) => r.status === "importado").length, results: results.filter((r) => r.status !== "ja_processado") };
}
