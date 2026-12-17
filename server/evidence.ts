import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { DATA_DIR, get, all, insert, update } from "./db.ts";
import { sha256, nowIso, addDays, uid, getSetting, audit } from "./util.ts";

export const EVIDENCE_DIR = path.join(DATA_DIR, "evidence");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg", "text/html": "html", "application/json": "json", "application/pdf": "pdf" };

export type EvidenceKind = "screenshot_page" | "screenshot_ad" | "html_render" | "raw_html" | "raw_json" | "dossier";
export const KIND_LABEL: Record<string, string> = {
  screenshot_page: "Screenshot original da página", screenshot_ad: "Recorte aproximado do anúncio", html_render: "Renderização do HTML original (não é screenshot)",
  raw_html: "HTML original da SERP", raw_json: "Resposta bruta do fornecedor", dossier: "Dossiê PDF",
};

/** Armazena um arquivo de evidência como WORM lógico: escrita exclusiva (flag wx), somente-leitura, hash SHA-256 e encadeamento. */
export function storeEvidence(o: { runId?: number; adId?: number; kind: EvidenceKind; data: Buffer | string; mime: string; status: "completa" | "incompleta" | "sintetica" | "aproximada"; synthetic?: boolean; note?: string }) {
  const buf = Buffer.isBuffer(o.data) ? o.data : Buffer.from(o.data);
  const hash = sha256(buf);
  const capturedAt = nowIso();
  const id = uid("EV-");
  const dir = path.join(EVIDENCE_DIR, capturedAt.slice(0, 4), capturedAt.slice(5, 7));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}-${hash.slice(0, 12)}.${EXT[o.mime] || "bin"}`);
  fs.writeFileSync(file, buf, { flag: "wx" });
  fs.chmodSync(file, 0o444);
  const prev = get<any>("SELECT chain_hash FROM evidence ORDER BY id DESC LIMIT 1");
  const chainPrev = prev?.chain_hash || "GENESIS";
  const chainHash = sha256(`${chainPrev}|${id}|${hash}|${capturedAt}`);
  const ret = getSetting("retention");
  const rowId = insert("evidence", {
    uid: id, run_id: o.runId, ad_id: o.adId, kind: o.kind, path: path.relative(DATA_DIR, file), mime: o.mime, size: buf.length, sha256: hash,
    captured_at: capturedAt, chain_prev: chainPrev, chain_hash: chainHash, status: o.status, synthetic: o.synthetic ? 1 : 0, note: o.note,
    retention_until: addDays(capturedAt, o.kind.startsWith("raw") ? ret.rawDays : ret.evidenceDays), tsa_status: process.env.TSA_URL ? "pendente" : "nao_configurado",
  });
  if (process.env.TSA_URL && !o.synthetic) requestTimestamp(rowId).catch(() => {});
  return { id: rowId, uid: id, sha256: hash };
}

/** Carimbo de tempo RFC 3161 por TSA externa (ex.: FreeTSA, ICP-Brasil ACT). Token .tsr preservado junto à evidência. */
export async function requestTimestamp(evidenceId: number) {
  const ev = get<any>("SELECT * FROM evidence WHERE id=?", [evidenceId]);
  if (!ev || !process.env.TSA_URL) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tsq-"));
  try {
    const tsq = path.join(tmp, "req.tsq");
    execFileSync("openssl", ["ts", "-query", "-digest", ev.sha256, "-sha256", "-cert", "-out", tsq]);
    const r = await fetch(process.env.TSA_URL, { method: "POST", headers: { "Content-Type": "application/timestamp-query" }, body: fs.readFileSync(tsq) });
    if (!r.ok) throw new Error(`TSA HTTP ${r.status}`);
    const tsr = Buffer.from(await r.arrayBuffer());
    const out = path.join(EVIDENCE_DIR, "tsa", `${ev.uid}.tsr`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, tsr, { flag: "wx" });
    update("evidence", evidenceId, { tsa_token_path: path.relative(DATA_DIR, out), tsa_status: "carimbado" });
  } catch (e: any) {
    update("evidence", evidenceId, { tsa_status: "falhou: " + String(e.message).slice(0, 120) });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

export function evidencePath(ev: any) { return path.join(DATA_DIR, ev.path); }

export function verifyEvidence(id: number, user?: any) {
  const ev = get<any>("SELECT * FROM evidence WHERE id=?", [id]);
  if (!ev) return null;
  let fileOk = false, actual = null as string | null, exists = false;
  try { const buf = fs.readFileSync(evidencePath(ev)); exists = true; actual = sha256(buf); fileOk = actual === ev.sha256; } catch {}
  const chainOk = sha256(`${ev.chain_prev}|${ev.uid}|${ev.sha256}|${ev.captured_at}`) === ev.chain_hash;
  const prev = ev.chain_prev === "GENESIS" ? null : get<any>("SELECT id FROM evidence WHERE chain_hash=?", [ev.chain_prev]);
  const linkOk = ev.chain_prev === "GENESIS" || !!prev;
  const result = { id, uid: ev.uid, exists, fileOk, chainOk, linkOk, expected: ev.sha256, actual, verifiedAt: nowIso(), ok: exists && fileOk && chainOk && linkOk };
  if (user) audit(user, "evidencia.verificar", "evidence", ev.uid, { ok: result.ok });
  return result;
}

export function verifyAllEvidence(limit = 100000) {
  const rows = all<any>("SELECT id FROM evidence ORDER BY id LIMIT ?", [limit]);
  let ok = 0; const failures: any[] = [];
  for (const r of rows) { const v = verifyEvidence(r.id)!; if (v.ok) ok++; else failures.push(v); }
  return { total: rows.length, ok, failures: failures.slice(0, 50) };
}

// ------------------------------------------------------------- Renderização com navegador local (opcional)
let browserPromise: Promise<any> | null = null;
export async function browser() {
  if (!browserPromise) {
    browserPromise = (async () => {
      const req = createRequire(import.meta.url);
      let pw: any;
      try { pw = req("playwright"); } catch { pw = req("/opt/node-tools/node_modules/playwright"); }
      return pw.chromium.launch();
    })();
  }
  return browserPromise;
}

/** Recorta o anúncio a partir do screenshot ORIGINAL usando as coordenadas fornecidas. O resultado é rotulado como aproximado. */
export async function cropAd(png: Buffer, rect: { x: number; y: number; width: number; height: number }, mime = "image/png") {
  try {
    const b = await browser();
    const page = await b.newPage({ viewport: { width: Math.ceil(rect.x + rect.width + 20), height: Math.ceil(rect.y + rect.height + 20) } });
    await page.setContent(`<body style="margin:0"><img src="data:${mime};base64,${png.toString("base64")}"></body>`);
    const pad = 8;
    const out = await page.screenshot({ clip: { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad), width: rect.width + pad * 2, height: rect.height + pad * 2 } });
    await page.close();
    return out as Buffer;
  } catch { return null; }
}

/** Renderiza o HTML original retornado pelo fornecedor. NÃO é screenshot original; é rotulado como renderização. */
export async function renderHtml(html: string, device: string) {
  try {
    const b = await browser();
    const page = await b.newPage({ viewport: device === "mobile" ? { width: 412, height: 915 } : { width: 1366, height: 900 }, javaScriptEnabled: false });
    await page.route("**/*", (route: any) => (route.request().resourceType() === "document" ? route.continue() : route.abort()));
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 15000 });
    const out = await page.screenshot({ fullPage: true });
    await page.close();
    return out as Buffer;
  } catch { return null; }
}

export async function shutdownBrowser() { if (browserPromise) (await browserPromise).close().catch(() => {}); }
