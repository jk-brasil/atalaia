/* Atalaia — extração passiva da página de resultados já aberta pelo colaborador.
 * Lê apenas o DOM visível: não faz buscas, não clica, não interage com anúncios.
 * Usado pela extensão (content script) e pelo servidor (HTML salvo enviado manualmente). */
function atalaiaExtract(doc, win) {
  const txt = (el) => (el ? (el.innerText || el.textContent || "") : "").replace(/\s+/g, " ").trim();
  const clean = (h) => (h || "").toLowerCase().replace(/^www\./, "").replace(/\.$/, "") || null;
  const hostOf = (u) => {
    if (!u) return null;
    try {
      const url = new URL(u, "https://www.google.com.br");
      if (/(^|\.)googleadservices\.com$|(^|\.)google\.[a-z.]+$|(^|\.)doubleclick\.net$/.test(url.hostname)) {
        const inner = url.searchParams.get("adurl") || url.searchParams.get("url") || url.searchParams.get("q");
        return inner && /^https?:/.test(inner) ? clean(new URL(inner).hostname) : null;
      }
      return clean(url.hostname);
    } catch { return null; }
  };
  const hostFromDisplay = (s) => { const m = (s || "").match(/([a-z0-9-]+\.)+[a-z]{2,}(\.[a-z]{2})?/i); return m ? clean(m[0]) : null; };
  let href = "";
  try { href = (win && win.location && win.location.href) || (doc.location && doc.location.href) || ""; } catch {}
  let term = "";
  try { term = new URL(href || "https://x/").searchParams.get("q") || ""; } catch {}
  if (!term) { const box = doc.querySelector('textarea[name="q"], input[name="q"]'); term = box ? (box.value || box.getAttribute("value") || box.textContent || "") : ""; }

  let blocks = Array.from(doc.querySelectorAll("[data-text-ad]"));
  if (!blocks.length) blocks = Array.from(doc.querySelectorAll("#tads > div, #tadsb > div, #bottomads > div")).filter((b) => b.querySelector("a[href]"));
  const dpr = (win && win.devicePixelRatio) || 1;
  const ads = [];
  blocks.forEach((b) => {
    const link = b.querySelector("a[data-pcu]") || b.querySelector("a[href]");
    const pcu = link ? (link.getAttribute("data-pcu") || "").split(",")[0] : "";
    const titleEl = b.querySelector('[role="heading"]') || b.querySelector("h3");
    const title = txt(titleEl);
    const dtld = (b.querySelector("[data-dtld]") || {}).getAttribute ? b.querySelector("[data-dtld]")?.getAttribute("data-dtld") : null;
    const cite = b.querySelector("cite");
    const displayCandidates = Array.from(b.querySelectorAll("span, cite, div")).map(txt).filter((t) => t.length < 120 && /([a-z0-9-]+\.)+[a-z]{2,}/i.test(t) && !/\s{2,}/.test(t));
    const displayUrl = txt(cite) || displayCandidates.find((t) => !t.includes(" ") || t.includes("›")) || "";
    const domain = clean(dtld) || hostOf(pcu) || hostFromDisplay(displayUrl) || hostOf(link && link.getAttribute("href"));
    let description = txt(b.querySelector("[data-sncf]")) || "";
    if (!description) {
      description = txt(b);
      for (const part of [title, displayUrl, "Patrocinado", "Sponsored", "Anúncio"]) if (part) description = description.split(part).join(" ");
      description = description.replace(/\s+/g, " ").trim().slice(0, 400);
    }
    const label = Array.from(b.querySelectorAll("span")).map(txt).find((t) => /^(Patrocinad[oa]|Sponsored|Anúncio)$/i.test(t));
    const nameEl = b.querySelector("span[class] > span[class]");
    const advertiserName = label && nameEl && txt(nameEl) !== label && txt(nameEl).length < 60 ? txt(nameEl) : null;
    let rect = null;
    try {
      const r = b.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) rect = { x: Math.round(r.left * dpr), y: Math.round(r.top * dpr), width: Math.round(r.width * dpr), height: Math.round(r.height * dpr) };
    } catch {}
    if (!title && !domain) return;
    ads.push({
      position: ads.length + 1,
      block: b.closest("#tadsb, #bottomads") ? "bottom" : b.closest("#tads") ? "top" : "other",
      title, description, displayUrl, domain, targetUrl: pcu || null, advertiserName, rect,
    });
  });

  const organic = [];
  const seen = new Set();
  Array.from(doc.querySelectorAll("#search a h3, #rso a h3")).forEach((h) => {
    const a = h.closest("a");
    if (!a || a.closest("[data-text-ad], #tads, #tadsb, #bottomads")) return;
    const d = hostOf(a.getAttribute("href"));
    if (!d || seen.has(d)) return;
    seen.add(d);
    organic.push({ position: organic.length + 1, domain: d });
  });

  let googleLocation = null;
  const foot = doc.querySelector("#footcnt, #fbar, footer");
  if (foot) {
    const el = Array.from(foot.querySelectorAll("span, div")).find((e) => /(com base|based on|de acordo com|from your)/i.test(txt(e)) && txt(e).length < 160);
    if (el) googleLocation = txt(el.parentElement && txt(el.parentElement).length < 200 ? el.parentElement : el);
  }
  const bodyText = txt(doc.body).slice(0, 200000);
  const sponsoredLabel = /\b(Patrocinad[oa]s?|Sponsored)\b/.test(bodyText);
  const captcha = !!doc.querySelector("#captcha-form, form#challenge-form") || /unusual traffic|tráfego incomum/i.test(bodyText);
  return { term, pageUrl: href, ads, organic, googleLocation, sponsoredLabel, captcha, viewport: win ? { width: win.innerWidth, height: win.innerHeight, dpr } : null };
}
if (typeof module !== "undefined") module.exports = { atalaiaExtract };
