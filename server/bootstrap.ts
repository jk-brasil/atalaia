import crypto from "node:crypto";
import { get, insert, all } from "./db.ts";
import { createUser } from "./auth.ts";
import { loadGeo } from "./geo.ts";

const TEMPLATES: Record<string, { subject: string; body: string }> = {
  amigavel: {
    subject: "{{marca}} — uso da marca em anúncios patrocinados",
    body: `Prezados(as) da {{anunciante}},

Esperamos que estejam bem. Somos da equipe de Marketing da {{empresa}}.

Identificamos anúncios patrocinados de {{dominio}} exibidos em pesquisas pelos termos {{termos}}, que correspondem à marca {{marca}}. As ocorrências foram observadas entre {{data_primeira}} e {{data_ultima}}, em localidades como {{municipios}}.

Entendemos que isso pode decorrer de configurações de correspondência ampla. Por isso, pedimos gentilmente que avaliem a inclusão desses termos como palavras-chave negativas em suas campanhas.

Evidências de referência:
{{lista_evidencias}}

Ficamos à disposição para conversar.

Atenciosamente,
Marketing — {{empresa}}`,
  },
  lembrete: {
    subject: "Lembrete: uso da marca {{marca}} em anúncios patrocinados",
    body: `Prezados(as) da {{anunciante}},

Retomamos nosso contato anterior sobre anúncios exibidos para os termos {{termos}}. Novas ocorrências foram observadas até {{data_ultima}}.

Solicitamos, cordialmente, a negativação desses termos até {{prazo}}.

Evidências atualizadas:
{{lista_evidencias}}

Atenciosamente,
Marketing — {{empresa}}`,
  },
  extrajudicial: {
    subject: "Notificação extrajudicial — uso indevido da marca {{marca}}",
    body: `À {{anunciante}} (CNPJ {{cnpj}})

[[JURIDICO]]NOTIFICAÇÃO EXTRAJUDICIAL

A {{empresa}}, titular da marca {{marca}}, vem por meio desta NOTIFICAR Vossa Senhoria acerca da veiculação de anúncios patrocinados vinculados a pesquisas pela referida marca, conforme evidências anexas, o que pode configurar uso indevido de marca e concorrência desleal, nos termos da Lei nº 9.279/1996.

Requer-se a cessação da conduta, com a negativação dos termos indicados, no prazo de 5 (cinco) dias a contar do recebimento desta, sob pena de adoção das medidas cabíveis.[[/JURIDICO]]

Termos envolvidos: {{termos}}
Período das ocorrências: {{data_primeira}} a {{data_ultima}}
Evidências (com hash SHA-256):
{{lista_evidencias}}

{{empresa}}`,
  },
  reincidencia: {
    subject: "Notificação extrajudicial — reincidência no uso da marca {{marca}}",
    body: `À {{anunciante}} (CNPJ {{cnpj}})

[[JURIDICO]]NOTIFICAÇÃO EXTRAJUDICIAL — REINCIDÊNCIA

A {{empresa}}, titular da marca {{marca}}, constatou a retomada da veiculação de anúncios patrocinados vinculados à sua marca, após tratativas anteriores (acordo de {{data_acordo}}, quando aplicável). Requer-se a imediata cessação da conduta, sem prejuízo das medidas judiciais cabíveis.[[/JURIDICO]]

Novas ocorrências: {{data_primeira}} a {{data_ultima}} — termos {{termos}}.
Evidências:
{{lista_evidencias}}

{{empresa}}`,
  },
  confirmacao: { subject: "Confirmação de recebimento — {{marca}}", body: "Prezados(as),\n\nConfirmamos o recebimento de sua resposta. Seguiremos acompanhando as ocorrências.\n\nAtenciosamente,\n{{empresa}}" },
  encerramento: { subject: "Encerramento da ocorrência — {{marca}}", body: "Prezados(as) da {{anunciante}},\n\nAgradecemos a colaboração. Não observamos novas ocorrências e encerramos este caso em {{data_hoje}}. Seguiremos monitorando.\n\nAtenciosamente,\n{{empresa}}" },
};

export function bootstrap() {
  const muns = loadGeo();
  if (!get("SELECT 1 FROM users LIMIT 1")) {
    const email = process.env.ADMIN_EMAIL || "admin@atalaia.local";
    const pw = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");
    createUser("Administrador", email, "admin", pw);
    if (!process.env.ADMIN_PASSWORD) console.log(`\n  Usuário administrador criado: ${email}  senha: ${pw}\n  (defina ADMIN_PASSWORD no .env para escolher a senha)\n`);
  }
  if (!get("SELECT 1 FROM brands LIMIT 1")) {
    const b = insert("brands", { company: "Senior Sistemas", name: "Senior", own_domains: JSON.stringify(["senior.com.br"]), aliases: JSON.stringify(["Senior Sistemas", "Sistemas Senior", "Software Senior"]), color: "#2F5BEA" });
    const prod: Record<string, number> = {};
    for (const p of ["Senior ERP", "Senior HCM", "Senior WMS", "Senior TMS", "Senior Brain", "Wiipo"]) prod[p] = insert("products", { brand_id: b, name: p });
    const groups: Record<string, number> = {};
    for (const g of ["Institucional", "Produtos", "Intenção comercial", "Variações"]) groups[g] = insert("keyword_groups", { name: g, brand_id: b });
    const kws: [string, string, string, number, string?][] = [
      ["Senior", "Institucional", "institucional", 3], ["Senior Sistemas", "Institucional", "institucional", 4], ["Sistemas Senior", "Institucional", "institucional", 3], ["Software Senior", "Institucional", "institucional", 3],
      ["Senior ERP", "Produtos", "produto", 5, "Senior ERP"], ["Senior HCM", "Produtos", "produto", 5, "Senior HCM"], ["Senior WMS", "Produtos", "produto", 4, "Senior WMS"], ["Senior TMS", "Produtos", "produto", 4, "Senior TMS"], ["Senior Brain", "Produtos", "produto", 3, "Senior Brain"], ["Wiipo", "Produtos", "produto", 4, "Wiipo"],
      ["Contratar Senior", "Intenção comercial", "comercial", 5], ["Preço Senior ERP", "Intenção comercial", "comercial", 5, "Senior ERP"], ["Sistema Senior", "Intenção comercial", "comercial", 4], ["Demonstração Senior", "Intenção comercial", "comercial", 5], ["Software de gestão Senior", "Intenção comercial", "comercial", 4, "Senior ERP"],
    ];
    for (const [term, g, intent, weight, product] of kws) insert("keywords", { term, brand_id: b, group_id: groups[g], intent, weight, status: "active", origin: "inicial", product_id: product ? prod[product] : null });
  }
  if (!get("SELECT 1 FROM templates LIMIT 1")) {
    for (const [kind, t] of Object.entries(TEMPLATES)) {
      const legal = kind === "extrajudicial" || kind === "reincidencia";
      insert("templates", { kind, version: 1, name: kind, subject: t.subject, body: t.body, status: legal ? "rascunho" : "aprovado", approved_at: legal ? null : new Date().toISOString() });
    }
  }
  if (!get("SELECT 1 FROM notification_rules LIMIT 1")) {
    insert("notification_rules", { trigger: "*", channels: JSON.stringify(["app"]), recipients: "[]", min_severity: "baixa", digest_minutes: 0 });
    insert("notification_rules", { trigger: "*", channels: JSON.stringify(["email", "teams"]), recipients: "[]", min_severity: "alta", digest_minutes: 0 });
    insert("notification_rules", { trigger: "*", channels: JSON.stringify(["email"]), recipients: "[]", min_severity: "baixa", digest_minutes: 1440 });
  }
  if (!get("SELECT 1 FROM monitors LIMIT 1")) {
    const kwIds = all<any>("SELECT id FROM keywords").map((k) => k.id);
    insert("monitors", { name: "Brasil — capitais e principais cidades", brand_id: 1, keyword_ids: JSON.stringify(kwIds), geo: JSON.stringify({ mode: "priority" }), devices: JSON.stringify(["desktop", "mobile"]), frequency_minutes: 60, provider: "dataforseo", status: "draft", budget_monthly: 8000, budget_daily: 400, intensify: JSON.stringify([{ hours: [8, 9, 10, 11, 14, 15, 16, 17], multiplier: 1.5, ufs: ["SP", "PR", "SC"] }]) });
  }
  return { municipalities: muns };
}
