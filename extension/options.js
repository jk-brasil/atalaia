const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let chosen = null;
async function call(path) {
  const base = $("serverUrl").value.trim().replace(/\/$/, "");
  const r = await fetch(base + "/api" + path, { headers: { Authorization: "Bearer " + $("token").value.trim() } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Erro " + r.status);
  return j;
}
async function ensurePermission() {
  const origin = new URL($("serverUrl").value.trim()).origin + "/*";
  return chrome.permissions.request({ origins: [origin] });
}
(async () => {
  const c = await chrome.storage.local.get(["serverUrl", "token", "ibge", "cityLabel"]);
  $("serverUrl").value = c.serverUrl || ""; $("token").value = c.token || "";
  if (c.ibge) { chosen = { ibge: c.ibge, label: c.cityLabel }; $("cityNow").textContent = "Cidade atual: " + c.cityLabel; }
})();
let t;
$("city").addEventListener("input", () => {
  clearTimeout(t);
  t = setTimeout(async () => {
    try {
      await ensurePermission();
      const list = await call("/capture/municipalities?q=" + encodeURIComponent($("city").value));
      $("cities").innerHTML = list.map((m) => `<li><a data-i="${m.ibge}" data-l="${esc(m.name)}/${m.uf}">${esc(m.name)}/${m.uf}</a><span class="muted">${m.ibge}</span></li>`).join("");
      document.querySelectorAll("#cities a").forEach((a) => a.addEventListener("click", () => { chosen = { ibge: Number(a.dataset.i), label: a.dataset.l }; $("cityNow").textContent = "Cidade escolhida: " + chosen.label; $("cities").innerHTML = ""; }));
    } catch (e) { $("cities").innerHTML = `<li class="muted">${esc(e.message)}</li>`; }
  }, 300);
});
$("save").addEventListener("click", async () => {
  $("msg").textContent = "Testando…";
  try {
    if (!(await ensurePermission())) throw new Error("Permissão de acesso ao portal negada.");
    const me = await call("/capture/ping");
    await chrome.storage.local.set({ serverUrl: $("serverUrl").value.trim(), token: $("token").value.trim(), ibge: chosen?.ibge || me.tokenIbge || null, cityLabel: chosen?.label || null });
    $("msg").textContent = `Conectado como ${me.user.name}.`;
  } catch (e) { $("msg").textContent = e.message; }
});
