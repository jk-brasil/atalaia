# TASKS.md — progresso e bloqueios

_Atualizado em 17/12/2026._

## Concluído
- [x] Backend completo (API REST, coleta, agenda 24/7, evidências, casos/cadência/aprovações, score, finanças, IA, relatórios, alertas, auditoria).
- [x] Frontend completo (15 módulos, design system, filtros globais, busca Ctrl+K, temas, mapa, drill-down).
- [x] Seed de 60 dias simulados (provedor demo, dados fictícios `.example`).
- [x] Testes de regras críticas (`npm test`: 28/28 no total — core 8, free 7, automation 8, contactfinder 5) — score, parceiros, aprovação/invalidação, jurídico, evidência, dimensionamento, auditoria.
- [x] PoC com fornecedores reais (`npm run poc`) — reporta BLOQUEADO sem credenciais.
- [x] Documentação (CLAUDE.md, REQUIREMENTS.md, ARCHITECTURE.md, README.md).

## Modo sem integrações pagas (concluído)
- [x] Coleta assistida: extensão Chrome/Edge, envio manual com extração de HTML e anotação, tokens pessoais, roteiro do dia, painel de capturas, calculadora de capacidade.
- [x] Importação de Auction Insights (Google Ads) com vínculo aos anunciantes observados.
- [x] Chave `plan.freeMode` bloqueando SERP pago, IA por API e WhatsApp. Tela Configurações → Plano sem custo.
- [x] Link para o Centro de Transparência de Anúncios no perfil do anunciante.
- [x] Testes: `server/tests/free.test.ts` (7). A extensão carrega no Chromium sem erros. O fluxo de token, CORS e envio foi verificado por HTTP.
- [ ] Validar o extrator em páginas reais do Google com colaboradores (o DOM pode variar); ajustar seletores se necessário.
- [ ] Publicar a extensão na Chrome Web Store (privada/não listada) para dispensar o modo desenvolvedor (taxa única de US$ 5 do Google para conta de desenvolvedor).

## Fontes automáticas sem custo (concluído — validação real pendente)
- [x] `quota.ts`: a cota gratuita do SerpApi é imposta no modo sem custo (agendador e `executeRun`), com reserva para o Centro de Transparência, Account API e plano do monitor automático gratuito.
- [x] `googleads.ts`: OAuth + searchStream → `gads_daily/geo/hourly/terms` + `media_metrics` (`google_ads`).
- [x] `mailbox.ts`: IMAP do relatório de leilão agendado, com remetentes permitidos, DKIM/SPF, links só para domínios Google e anexos ZIP/GZ/XLSX.
- [x] `transparency.ts`: consulta semanal dos concorrentes de maior score; criativos no perfil do anunciante (aba Criativos).
- [x] `automation.ts` no job horário + tela *Fontes automáticas* + configurações (Plano sem custo). Demonstração fictícia em `seedAutomationDemo()`.
- [x] Testes: `server/tests/automation.test.ts` (8), com fetch e e-mails simulados.
- [ ] Validar as GAQL com uma conta real (em especial `geographic_view` + `geo_target_city` e `search_term_view`) e conferir os nomes de campo do engine de Transparência do SerpApi.
- [ ] Confirmar se o e-mail agendado do Google Ads chega como anexo ou como link com login para a caixa escolhida (ajustar o agendamento se for link).

## Localização de contatos por busca booleana (concluído)
- [x] `server/contactfinder.ts`: strings booleanas (Google `site:linkedin.com/in`, menções `"@dominio"`; LinkedIn só por link manual), execução opcional pelo SerpApi (reserva da cota, evidência `raw_json`), dedução do padrão de e-mail, checagem MX. Sem sondagem SMTP.
- [x] E-mail deduzido entra como `validation='sugerido'`: fica fora da seleção automática de destinatários (`cases.ts`) e a aprovação recusa destinatário sugerido até alguém clicar em **Validar**.
- [x] UI: Anunciante → Cadastro e contatos → **Localizar contato**. Testes: `server/tests/contactfinder.test.ts` (5).

## Bloqueios externos (o que falta para validação real)
| Item | Falta | Impacto enquanto ausente |
|---|---|---|
| Coleta SERP real | `DATAFORSEO_LOGIN/PASSWORD` (recomendado) e/ou `SERPAPI_KEY`, `BRIGHTDATA_API_TOKEN/ZONE` | Somente dados simulados; PoC não comprova geolocalização/custo reais |
| Envio de e-mail | `SMTP_URL`, `SMTP_FROM` (domínio com SPF/DKIM) | Envios ficam "simulado" em `data/outbox` |
| Carimbo de tempo | `TSA_URL` (FreeTSA para testes; ACT ICP-Brasil para valor jurídico) | Evidências com SHA-256 + cadeia, sem carimbo de terceiro |
| Dados oficiais de mídia | `GOOGLE_ADS_*` (developer token aprovado + OAuth + customer ID); GA4 e HubSpot ainda não integrados | Financeiro usa estimativas + importação CSV; tela Fontes automáticas mostra dados fictícios |
| Coleta automática gratuita | `SERPAPI_KEY` (plano gratuito) e `IMAP_*` (caixa dedicada + relatório agendado no Google Ads) | Sem SERP real automática nem leilão automático |
| IA | `ANTHROPIC_API_KEY` | Assistente/semântica usam motores determinísticos |
| Alertas externos | `TEAMS_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`, `WHATSAPP_TOKEN/PHONE_ID` (WhatsApp Cloud API com modelo aprovado) | Apenas in-app/e-mail simulado |
| Validação jurídica | Jurídico da Senior aprovar modelos extrajudiciais | Extrajudiciais ficam `bloqueado_modelo` (por design) |

## Próximos passos sugeridos
1. Contratar DataForSEO (sandbox) → `npm run poc -- --device both` em 4 capitais → comparar com Bright Data.
2. Migrar para PostgreSQL + fila + object storage WORM antes de passar de ~1 mi consultas/mês (ver ARCHITECTURE.md).
3. Conectar Google Ads API/GA4 para substituir estimativas por dados oficiais.
4. SSO (SAML/OIDC) e multi-tenant para comercialização.
