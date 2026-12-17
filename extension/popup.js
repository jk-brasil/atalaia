/* Popup: lê a página aberta pelo usuário e envia a captura somente após o clique em "Registrar". */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let cfg = {}, tab = null, info = null;

async function api(path, opts = {}) {
  const r = await fetch(cfg.serverUrl.replace(/\/$/, "") + "/api" + path, { ...opts, headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.token, ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Erro " + r.status);
  return j;
}
async function sha256Hex(buf) { const h = await crypto.subtle.digest("SHA-256", buf); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
const isSerp = (u) => { try { const x = new URL(u); return /(^|\.)google\.[a-z.]+$/.test(x.hostname) && x.pathname === "/search"; } catch { return false; } };

async function readPage() {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.scrollTo(0, 0) });
  await new Promise((r) => setTimeout(r, 350));
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["extract.js"] });
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => atalaiaExtract(document, window) });
  return result;
}

function renderPage() {
  if (!info) { $("page").innerHTML = `<div class="box small muted">Abra uma busca do Google (google.com.br/search) para registrar a página.</div>`; return; }
  if (info.captcha) { $("page").innerHTML = `<div class="box warn small"><b>CAPTCHA ou aviso de tráfego incomum.</b><br>A plataforma não contorna esses controles. Pare e tente mais tarde.</div>`; return; }
  $("page").innerHTML = `<div class="box"><div class="kv small">
      <span class="muted">Termo</span><b>${esc(info.term) || "—"}</b>
      <span class="muted">Anúncios</span><b>${info.ads.length}${!info.ads.length && info.sponsoredLabel ? " (há rótulo Patrocinado: anote no portal)" : ""}</b>
      <span class="muted">Orgânicos</span><span>${info.organic.length}</span>
      <span class="muted">Sua cidade</span><span>${esc(cfg.cityLabel || "não definida")}</span>
      <span class="muted">Google diz</span><span>${esc(info.googleLocation || "localização não exibida")}</span></div>
      ${info.ads.slice(0, 4).map((a) => `<div class="small" style="margin-top:6px"><span class="pill">${a.block === "bottom" ? "inferior" : "superior"} ${a.position}</span> ${esc(a.domain || "")} — ${esc(a.title).slice(0, 60)}</div>`).join("")}
      <button class="btn primary" id="send" style="margin-top:10px" ${!cfg.ibge ? "disabled" : ""}>Registrar captura</button>
      ${!cfg.ibge ? `<div class="small muted" style="margin-top:4px">Defina sua cidade nas configurações.</div>` : ""}</div>`;
  $("send")?.addEventListener("click", send);
}

async function send() {
  const btn = $("send"); btn.disabled = true; btn.textContent = "Enviando…";
  try {
    info = await readPage();
    if (info.captcha) { renderPage(); return; }
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
    const [{ result: html }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.documentElement.outerHTML });
    const body = {
      source: "extensao", term: info.term, ibge: cfg.ibge, device: navigator.userAgentData?.mobile ? "mobile" : "desktop",
      pageUrl: info.pageUrl, ads: info.ads, organic: info.organic, googleLocation: info.googleLocation, sponsoredLabel: info.sponsoredLabel, captcha: info.captcha,
      viewport: info.viewport, incognito: !!tab.incognito, clientCapturedAt: new Date().toISOString(), extractorVersion: "1.0", userAgent: navigator.userAgent,
      screenshot: { base64: dataUrl, mime: "image/png", sha256: await sha256Hex(bytes) }, html: html && html.length < 8e6 ? html : null,
    };
    const r = await api("/capture/submit", { method: "POST", body: JSON.stringify(body) });
    $("result").innerHTML = `<div class="box ${r.review === "anotar" ? "warn" : "ok"} small"><b>${r.review === "anotar" ? "Registrada — requer anotação" : "Captura registrada"}</b> (#${r.runId})<br>${r.competitorAds} anúncio(s) de terceiros. ${esc(r.message || "")}</div>`;
    loadPlan();
  } catch (e) { $("result").innerHTML = `<div class="box err small">${esc(e.message)}</div>`; }
  btn.disabled = false; btn.textContent = "Registrar captura";
}

async function loadPlan() {
  try {
    const p = await api("/capture/plan" + (cfg.ibge ? "?ibge=" + cfg.ibge : ""));
    $("progress").textContent = `${p.doneToday}/${p.goalPerDay} hoje · equipe ${p.teamToday}`;
    $("plan").innerHTML = p.items.slice(0, 12).map((k) => `<li><a data-u="${esc(k.searchUrl)}">${esc(k.term)}</a><span class="pill ${k.capturedTodayByMe ? "done" : ""}">${k.capturedTodayByMe ? "feito" : k.capturedTodayInCity ? "feito na cidade" : "pendente"}</span></li>`).join("");
    document.querySelectorAll("#plan a").forEach((a) => a.addEventListener("click", () => chrome.tabs.update(tab.id, { url: a.dataset.u })));
  } catch (e) { $("plan").innerHTML = `<li class="muted">${esc(e.message)}</li>`; }
}

(async () => {
  $("opts").addEventListener("click", (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  cfg = await chrome.storage.local.get(["serverUrl", "token", "ibge", "cityLabel"]);
  if (!cfg.serverUrl || !cfg.token) { $("who").innerHTML = `Configure o endereço do portal e seu token. <a href="#" id="go">Abrir configurações</a>`; $("go").onclick = () => chrome.runtime.openOptionsPage(); return; }
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { const me = await api("/capture/ping"); $("who").textContent = `${me.user.name} · ${cfg.cityLabel || "cidade não definida"}`; }
  catch (e) { $("who").textContent = e.message; }
  if (tab && isSerp(tab.url)) { try { info = await readPage(); } catch (e) { info = null; $("result").innerHTML = `<div class="box err small">${esc(e.message)}</div>`; } }
  renderPage(); loadPlan();
})();
