# REQUIREMENTS.md — requisitos e rastreabilidade

Fonte: especificação "PROJETO — BRAND PROTECTION & COMPETITIVE INTELLIGENCE" (seções 1–22). Status: ✅ implementado · 🟡 parcial/depende de credencial · ⛔ bloqueado externamente.

| # | Requisito | Onde | Status |
|---|---|---|---|
| Benchmark | Branddi, BrandMonitor, BrandVerity, The Search Monitor, Adthena, Marcode | ARCHITECTURE.md §Benchmark | ✅ |
| PoC SERP | Consultas geolocalizadas, pago × orgânico, evidência, comparação de fornecedores | `server/providers/*`, `scripts/poc-serp.ts`, Monitoramento → Fornecedores | 🟡 sem credenciais |
| UX | Sidebar, design system, filtros combináveis persistentes/compartilháveis, busca global (Ctrl+K), tabelas ordenáveis/personalizáveis, drill-down ≤3 cliques, claro/escuro, estados de carga/erro/vazio, identidade configurável | `client/src/*` | ✅ |
| Dashboard executivo | KPIs, tendência, mapa, matriz hora×dia, rankings, antes/depois, alertas, ações recomendadas | `pages/Dashboard.tsx` | ✅ |
| Monitoramento 24/7 | Monitores, agenda, amostragem estratificada rotativa sobre 5.571 municípios, fila, reprocessamento, dimensionamento obrigatório na ativação | `scheduler.ts`, `collector.ts`, `geo.ts`, `pages/Monitoring.tsx` | ✅ (coleta real 🟡) |
| Cobertura | Cobertura municipal, diversidade de localidades e cobertura efetiva de consultas separadas | `analytics.ts`, Dashboard/Inteligência | ✅ |
| Palavras-chave | Listas iniciais, grupos, importação, sugestão por IA com aprovação humana e custo estimado | `pages/Keywords.tsx`, `ai.ts` | ✅ |
| Inteligência competitiva | Explorador, biblioteca de criativos, tendências, geografia, insights | `intel.ts`, `pages/Intelligence.tsx` | ✅ |
| Anunciantes | Perfil, score, histórico, contatos, fatos com fonte, grafo de relações com revisão | `pages/Advertisers*.tsx` | ✅ |
| Evidências | Campos completos, SHA-256, cadeia, carimbo RFC 3161, write-once, retenção, legal hold, trilha de acesso, dossiê PDF | `evidence.ts`, `reports.ts` | ✅ (TSA 🟡) |
| Canais & parceiros | Regras de autorização (vigência, território, produto, termos, posição) | `classify.ts`, `pages/Partners.tsx` | ✅ |
| Central de aprovações | Fila, decisão individual, revalidação, força com justificativa, edição invalida aprovação | `cases.ts`, `pages/Approvals.tsx` | ✅ |
| Comunicações | Cadência D0 amigável / D+3 lembrete / D+7 extrajudicial, modelos versionados com validação do Jurídico, blocos jurídicos protegidos | `cases.ts`, `pages/Cases.tsx` | ✅ (SMTP 🟡) |
| Acordos | Registro, monitoramento de descumprimento, reincidência | `pages/Agreements.tsx`, `cases.ts` | ✅ |
| Brand Impact Score | 0–100, pesos e faixas configuráveis, redistribuição de dados ausentes, confiança | `score.ts`, Configurações | ✅ |
| Inteligência financeira | Observado × oficial × estimado, premissas e fórmulas, cenários conservador/provável/otimista, confiança, importação CSV | `finance.ts`, `pages/Finance.tsx` | ✅ (Ads/GA4/HubSpot ⛔) |
| Assistente de IA | Respostas com referências internas, sem invenção, conteúdo externo não confiável | `assistant.ts` | ✅ (Claude 🟡 sem chave → motor determinístico) |
| Alertas | In-app, e-mail, Teams, webhook, WhatsApp; regras | `notify.ts`, `pages/Alerts.tsx` | ✅ (canais externos 🟡) |
| Relatórios | PDF, Excel, CSV, PPTX, agendamento | `reports.ts`, `pages/Reports.tsx` | ✅ |
| Dimensionamento | Calculadora + cenários Econômico/Equilibrado/Intensivo/Cobertura nacional integral | `sizing.ts` | ✅ |
| Auditoria & saúde | Log encadeado e verificável, saúde operacional | `util.ts`, `pages/Audit.tsx` | ✅ |
| Opção sem integrações pagas | Coleta assistida (extensão + upload), Auction Insights por CSV, bloqueio de integrações pagas | `capture.ts`, `auction.ts`, `extension/`, `pages/Assisted.tsx`, `pages/Auction.tsx` | ✅ |
| Coleta automática sem custo e sem depender de pessoas | API do Google Ads (oficial), relatório de leilão por e-mail (IMAP), SerpApi no plano gratuito com trava de cota, Centro de Transparência BR | `googleads.ts`, `mailbox.ts`, `quota.ts`, `transparency.ts`, `automation.ts`, `pages/Automation.tsx` | ✅ (validação real pendente de credenciais) |
| Associar nome de contato a e-mail (busca booleana LinkedIn/Google) | Buscas montadas + execução no Google via SerpApi; padrão de e-mail do domínio; MX; e-mail sempre "sugerido" até validação humana | `contactfinder.ts`, `AdvertiserDetail.tsx` (Localizar contato) | ✅ |
| Segurança | Perfis (admin, marketing, jurídico, analista), sessões, auditoria, segredos em .env | `auth.ts` | ✅ |
