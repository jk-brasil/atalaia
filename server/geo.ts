import fs from "node:fs";
import path from "node:path";
import { all, get, run, tx, DATA_DIR } from "./db.ts";
import { parseCsv, stripAccents } from "./util.ts";

// Principais municípios (prioridade 2) — usados para amostragem representativa. Capitais recebem prioridade 3.
const MAJOR = `Guarulhos-SP Campinas-SP São Gonçalo-RJ Duque de Caxias-RJ São Bernardo do Campo-SP Nova Iguaçu-RJ Santo André-SP
Osasco-SP Jaboatão dos Guararapes-PE São José dos Campos-SP Ribeirão Preto-SP Uberlândia-MG Sorocaba-SP Contagem-MG Feira de Santana-BA
Joinville-SC Juiz de Fora-MG Londrina-PR Aparecida de Goiânia-GO Niterói-RJ Ananindeua-PA Belford Roxo-RJ Caxias do Sul-RS Campos dos Goytacazes-RJ
Serra-ES São João de Meriti-RJ Vila Velha-ES Mauá-SP Santos-SP São José do Rio Preto-SP Mogi das Cruzes-SP Diadema-SP Betim-MG Jundiaí-SP
Campina Grande-PB Maringá-PR Montes Claros-MG Piracicaba-SP Carapicuíba-SP Olinda-PE Cariacica-ES Bauru-SP Anápolis-GO Caucaia-CE
Itaquaquecetuba-SP Canoas-RS Pelotas-RS Vitória da Conquista-BA Ponta Grossa-PR Blumenau-SC Franca-SP Paulista-PE Cascavel-PR
Petrolina-PE Uberaba-MG Ribeirão das Neves-MG Guarujá-SP Praia Grande-SP Taubaté-SP Limeira-SP Santarém-PA Suzano-SP Petrópolis-RJ
Camaçari-BA Mossoró-RN Governador Valadares-MG Foz do Iguaçu-PR Chapecó-SC Itajaí-SC São José-SC Criciúma-SC Jaraguá do Sul-SC
Palhoça-SC Balneário Camboriú-SC Lages-SC Brusque-SC Novo Hamburgo-RS Santa Maria-RS Gravataí-RS Passo Fundo-RS Colombo-PR São José dos Pinhais-PR
Volta Redonda-RJ Barueri-SP Indaiatuba-SP Americana-SP Araraquara-SP São Carlos-SP Sete Lagoas-MG Divinópolis-MG Ipatinga-MG Imperatriz-MA
Juazeiro do Norte-CE Rio Verde-GO Dourados-MS Rondonópolis-MT Várzea Grande-MT Marabá-PA Parnamirim-RN Caruaru-PE Arapiraca-AL Itabuna-BA`;

export function loadGeo() {
  const count = get<any>("SELECT COUNT(*) n FROM municipalities")?.n || 0;
  if (count > 0) return count;
  const dir = path.join(DATA_DIR, "geo");
  const states = parseCsv(fs.readFileSync(path.join(dir, "estados.csv"), "utf8"));
  const muns = parseCsv(fs.readFileSync(path.join(dir, "municipios.csv"), "utf8"));
  const byCode: Record<string, any> = {};
  const major = new Set(MAJOR.split(/(?<=-[A-Z]{2})\s+/).map((s) => stripAccents(s.trim())));
  tx(() => {
    for (const s of states) {
      byCode[s.codigo_uf] = s;
      run("INSERT OR REPLACE INTO states (uf,codigo,name,region,lat,lon) VALUES (?,?,?,?,?,?)", [s.uf, Number(s.codigo_uf), s.nome, s.regiao, Number(s.latitude), Number(s.longitude)]);
    }
    for (const m of muns) {
      const st = byCode[m.codigo_uf];
      const key = stripAccents(`${m.nome}-${st.uf}`);
      const pr = m.capital === "1" ? 3 : major.has(key) ? 2 : 0;
      run("INSERT OR REPLACE INTO municipalities (ibge,name,uf,region,lat,lon,capital,tz,priority) VALUES (?,?,?,?,?,?,?,?,?)",
        [Number(m.codigo_ibge), m.nome, st.uf, st.regiao, Number(m.latitude), Number(m.longitude), Number(m.capital), m.fuso_horario || "America/Sao_Paulo", pr]);
    }
  });
  return muns.length;
}

export type GeoScope = { mode: "capitals" | "priority" | "ufs" | "municipios" | "national"; ufs?: string[]; municipios?: number[]; samplePerRun?: number; regions?: string[] };

export function resolveScope(geo: GeoScope) {
  let rows: any[];
  switch (geo.mode) {
    case "capitals": rows = all("SELECT * FROM municipalities WHERE capital=1 ORDER BY uf"); break;
    case "priority": rows = all("SELECT * FROM municipalities WHERE priority>=2 ORDER BY priority DESC, uf, name"); break;
    case "ufs": {
      const ufs = geo.ufs?.length ? geo.ufs : [];
      rows = ufs.length ? all(`SELECT * FROM municipalities WHERE uf IN (${ufs.map(() => "?").join(",")}) ORDER BY priority DESC, name`, ufs) : [];
      break;
    }
    case "municipios": {
      const ids = geo.municipios || [];
      rows = ids.length ? all(`SELECT * FROM municipalities WHERE ibge IN (${ids.map(() => "?").join(",")})`, ids) : [];
      break;
    }
    default: rows = all("SELECT * FROM municipalities ORDER BY priority DESC, uf, name");
  }
  if (geo.regions?.length) rows = rows.filter((r) => geo.regions!.includes(r.region));
  return rows;
}

/** Amostragem estratificada por UF com rotação: quotas proporcionais (maiores restos, rotacionados pelo offset),
 * metade da quota de cada estrato vem dos municípios prioritários e metade do restante, ambos em rodízio.
 * Assim cada execução cobre um subconjunto diferente e a diversidade de localização cresce ao longo do tempo. */
export function pickLocations(geo: GeoScope, offset: number, multiplier = 1) {
  const universe = resolveScope(geo);
  const n = geo.samplePerRun ? Math.min(universe.length, Math.ceil(geo.samplePerRun * multiplier)) : universe.length;
  if (n >= universe.length) return { picked: universe, universe: universe.length };
  const byUf = new Map<string, any[]>();
  for (const m of universe) { if (!byUf.has(m.uf)) byUf.set(m.uf, []); byUf.get(m.uf)!.push(m); }
  const strata = [...byUf.entries()].map(([uf, list]) => ({ uf, list, exact: (list.length / universe.length) * n, q: 0 }));
  strata.forEach((s) => (s.q = Math.floor(s.exact)));
  let rest = n - strata.reduce((a, s) => a + s.q, 0);
  const order = strata.map((s, i) => ({ i, r: s.exact - s.q })).sort((a, b) => b.r - a.r || a.i - b.i);
  // rotaciona quem recebe as vagas restantes para que estados pequenos também entrem periodicamente
  const rot = order.length ? offset % order.length : 0;
  const rotated = [...order.slice(rot), ...order.slice(0, rot)];
  for (let k = 0; rest > 0 && k < rotated.length; k++, rest--) strata[rotated[k].i].q++;
  const picked: any[] = [];
  for (const s of strata) {
    if (!s.q) continue;
    const pri = s.list.filter((m) => m.priority >= 2), oth = s.list.filter((m) => m.priority < 2);
    const fromPri = pri.length ? Math.min(pri.length, Math.ceil(s.q / 2)) : 0;
    for (let i = 0; i < fromPri; i++) picked.push(pri[(offset * fromPri + i) % pri.length]);
    const fromOth = s.q - fromPri;
    for (let i = 0; i < fromOth && oth.length; i++) picked.push(oth[(offset * fromOth + i) % oth.length]);
  }
  const uniq = [...new Map(picked.map((m) => [m.ibge, m])).values()].slice(0, n);
  return { picked: uniq, universe: universe.length };
}

export const municipalityCount = () => get<any>("SELECT COUNT(*) n FROM municipalities")?.n || 0;
