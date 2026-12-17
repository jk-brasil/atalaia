# ARCHITECTURE.md

## Visão geral
```
React (Vite) SPA ──/api──► Express 5 (server/routes.ts)
                              │
     ┌────────────┬───────────┼─────────────┬──────────────┬─────────────┐
 scheduler.ts  collector.ts  cases.ts     analytics.ts   reports.ts    assistant.ts
 (agenda 24/7, (SERP → ads,  (casos,      finance.ts     (PDF/XLSX/    (Claude, tool
  amostragem)   evidência,    cadência,   score.ts        CSV/PPTX)     loop local)
     │          classificação) aprovações) intel.ts
     ▼               │
 providers/ (DataForSEO | SerpApi | Bright Data | demo)   evidence.ts (write-once, SHA-256, cadeia, RFC 3161)
                              │
                   node:sqlite (WAL) + data/evidence/AAAA/MM/*
```
- **Camada de fornecedores** (`server/providers/types.ts`): interface `SerpProvider { configured, capabilities, search }`. Trocar/adicionar fornecedor = novo arquivo + registro em `providers/index.ts`; nada mais muda.
- **Pipeline de coleta**: `enqueueRun` (slot por termo×local×dispositivo, deduplicado) → `executeRun` → normalização dos anúncios → resolução do anunciante (domínio raiz) → análise semântica (regras determinísticas; IA opcional só para criativo inédito, cache por hash) → classificação de parceiro → evidências (JSON bruto, HTML, captura original ou renderização rotulada, recorte do anúncio) → `onOccurrence` (caso/cadência) → alertas.
- **Amostragem geográfica** (`geo.ts`): estratificada por UF/porte, rotativa por offset — em N ciclos cobre todos os municípios do escopo. A UI mostra cobertura municipal acumulada, diversidade e cobertura efetiva separadamente; nunca "todo o Brasil" sem a métrica.
- **Três entidades distintas**: `serp_runs` (consulta feita), `ads` (anúncio observado), palavra contratada (desconhecida; só inferível — a UI nunca afirma compra de termo).
- **Integridade**: evidência gravada com `wx` + `chmod 444`; `chain_hash = sha256(prev|uid|sha256|captured_at)`; verificação individual/global; carimbo RFC 3161 opcional (`TSA_URL`); `audit_log` encadeado (`verifyAuditChain`).
- **Comunicações**: `content_hash` cobre assunto, corpo, destinatários, cópias e anexos; `approved_hash` deve ser igual no envio; blocos `[[JURIDICO]]…[[/JURIDICO]]` têm `legal_hash` próprio — alteração por não-jurídico envia para `revisao_juridica`. Revalidação da ocorrência (janela configurável) antes do envio. Sem SMTP o envio é **simulado** (grava .eml em `data/outbox`), nunca marcado como enviado.
- **IA** (`assistant.ts`): Messages API com loop manual de ferramentas (consultas somente leitura ao banco), modelo padrão `claude-opus-5-5`, `thinking: adaptive`, fallback no servidor (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). Respostas citam referências internas (#anunciante, #evidência, #caso). Sem chave, motor determinístico. Alternativa avaliada: Claude Managed Agents (loop hospedado pela Anthropic) — não adotado para manter os dados de consulta no ambiente do cliente.

## Modo sem integrações pagas
| Função | Implementação gratuita | Limite honesto |
|---|---|---|
| Coleta SERP | Fornecedor `assistida` (`server/providers/assisted.ts`, `server/capture.ts`): extensão MV3 `extension/` (lê a página aberta pela pessoa, `captureVisibleTab`, SHA-256 no navegador e conferido no servidor) + envio manual com anotação | Sem 24/7; cobertura = cidades e horários dos colaboradores; localização **declarada** (o rodapé do Google é guardado como indício observado) |
| Extração | `extension/extract.js`, único extrator usado pela extensão e pelo servidor (HTML salvo, via Chromium sem JS da página); seletores `[data-text-ad]`, `#tads`/`#tadsb`, `data-pcu`/`adurl`, `data-dtld` | O DOM do Google muda: sem reconhecimento, a captura fica `anotar` e a imagem original é preservada |
| Concorrentes oficiais | `server/auction.ts`: importa o CSV de Auction Insights (pt/en, vírgula/ponto e vírgula/UTF-16 TSV, "< 10%", linha "Você"), deduplicado por SHA-256 | Não traz termo comprado nem local; a API do Google Ads não expõe essas métricas publicamente (só contas em allowlist) |
| Bloqueios | `plan.freeMode` → `scheduler`/`executeRun` recusam fornecedor pago, `aiAvailable()` = false, WhatsApp desativado | — |
| Segurança | Token pessoal `atl_…` (só o hash é guardado, revogável), aceito apenas em `/api/capture/*`; CORS só para origens `chrome-extension://`; captura com CAPTCHA é recusada | — |

O BigQuery público do Centro de Transparência de Anúncios foi avaliado e descartado: segundo relatos da comunidade, cobre o EEE e a Turquia, não o Brasil. Em vez disso, o perfil do anunciante tem um link para consulta manual.

## Fontes automáticas sem custo (sem depender de pessoas)
Robôs próprios contra o Google estão fora de questão: violam os termos do Google e exigiriam contornar CAPTCHA, o que as regras do projeto proíbem. A automação usa apenas canais oficiais ou autorizados, orquestrados por `server/automation.ts` (job horário do agendador, histórico em `job_runs`, alerta após 3 falhas seguidas):

| Fonte | Implementação | O que entrega | Limite honesto |
|---|---|---|---|
| API do Google Ads (conta da marca) | `server/googleads.ts`: OAuth refresh + REST `googleAds:searchStream` (v26). GAQL: `campaign` por dia × dispositivo (IS, IS de topo, IS perdida por classificação/orçamento), `geographic_view` com `geo_target_city` (local de presença, resolvido para IBGE via `geo_target_constant` + cache `geo_targets`), `campaign` × `segments.hour`, `search_term_view`. A cada 6 h (backfill de 30 dias) → `gads_*` + `media_metrics` (`source='google_ads'`) | Dados oficiais e diários para o Financeiro e para correlacionar pressão × IS perdida × CPC | Só a conta própria: não mostra concorrentes. O token de desenvolvedor depende de aprovação do Google. **Consultas pendentes de validação com credenciais reais** |
| Relatório de leilão por e-mail | `server/mailbox.ts`: IMAP (imapflow) + mailparser. Aceita só remetentes configurados (padrão `ads-noreply@google.com`) e recusa quando DKIM/SPF/DMARC falham. Lê anexos CSV/TSV/XLSX/ZIP/GZ ou baixa de links https restritos a `ads.google.com`, `*.google.com`, `storage.googleapis.com` e `*.googleusercontent.com`. Idempotente por Message-ID (`mail_messages`) e por SHA-256 | Auction Insights oficial e recorrente, sem intervenção | Sem termo nem local. Um link que exija login é rejeitado com orientação para agendar como anexo |
| SerpApi no plano gratuito | `server/quota.ts`: uso em `api_usage`, Account API (`account.json`, cache de 10 min), cota mensal + 50/h. Com `plan.freeMode` ativo, o SerpApi só roda dentro da cota (`freeModeBlock` no agendador, antes de enfileirar, e no `executeRun`), e o custo fica 0. `freeMonitorPlan()` dimensiona o monitor automático (≈8 consultas por execução, ~26 execuções/mês, 1 cidade por execução em rodízio) | SERP real, automática, de graça | 250 buscas/mês é uma **amostra pequena**, nunca cobertura nacional |
| Centro de Transparência (BR) | `server/transparency.ts`: SerpApi `engine=google_ads_transparency_center`, `region=2076`, `creative_format=text`, semanal, para até 8 concorrentes de maior score, usando a reserva de 15% da cota. A resposta bruta vira evidência `raw_json` | Criativos veiculados, primeira e última exibição | Não informa palavra-chave nem local; nomes de campos tratados defensivamente |

## Comparação de fornecedores de SERP
Preços de lista (USD) usados como padrão configurável — confirmar com proposta comercial.

| Critério | DataForSEO | SerpApi | Bright Data |
|---|---|---|---|
| Geolocalização por cidade | Sim (location_code / coordenadas) | Sim (nome canônico) | Sim (uule) |
| Mobile | Sim | Sim | Sim |
| Captura original da SERP | Sim (endpoint de screenshot, cobrado à parte) | Não (HTML original → renderização rotulada) | Depende do produto |
| Coordenadas dos anúncios | Sim (calculate_rectangles) | Não | Não |
| Custo padrão / 1 mil consultas | ~US$ 2,00 live (+ ~US$ 4,00/mil capturas) | ~US$ 9,17 (plano alto) | ~US$ 1,50 |
| Melhor uso | Evidência jurídica + volume | Validação/baixo volume | Volume com menor custo |

Recomendação: **DataForSEO como principal** (única com captura original + retângulos, essencial para dossiê), Bright Data como secundário de volume. Validação real pendente de credenciais (`npm run poc`).

## Dimensionamento (10 termos, 2 dispositivos, câmbio 5,4)
| Cenário | Consultas/mês | DataForSEO | SerpApi | Bright Data |
|---|---|---|---|---|
| Econômico | 309.600 | R$ 5,8 mil | R$ 15,5 mil | R$ 2,6 mil |
| Equilibrado | 4,32 mi | R$ 81 mil | R$ 216 mil | R$ 36,7 mil |
| Intensivo | 21,6 mi | R$ 405 mil | R$ 1,08 mi | R$ 184 mil |
| Cobertura nacional integral (5.571 × 10 × 2 × 24/dia) | 80,2 mi | R$ 1,5 mi | R$ 4,0 mi | R$ 682 mil |
Valores mensais estimados (coleta + armazenamento + processamento + IA), calculados por `server/sizing.ts`.

## Escala para produção (80 mi consultas/mês ≈ 31 req/s médios)
- SQLite → **PostgreSQL** (particionamento mensal de `ads`/`serp_runs`, TimescaleDB ou agregados materializados para os painéis).
- Agenda → **fila** (SQS/RabbitMQ/BullMQ) com workers horizontais idempotentes por slot; limites por fornecedor; DLQ para reprocessamento.
- Evidências → **object storage com Object Lock (WORM)** (S3/R2/GCS), ciclo de vida para retenção; carimbo RFC 3161 em lote (árvore de Merkle por hora).
- Fornecedores em modo assíncrono (task_post/webhook) para reduzir custo.
- Multi-tenant: `tenant_id` em todas as tabelas + RLS no Postgres; identidade visual já é configurável por instância.

## Benchmark (resumo objetivo)
| Produto | Foco | O que aproveitamos | Onde nos diferenciamos |
|---|---|---|---|
| Branddi (BR) | Brand bidding no Brasil, notificações automáticas | Fluxo de notificação e acordos | Aprovação humana individual obrigatória, cadeia de custódia |
| BrandMonitor | Monitoramento de marca e afiliados | Classificação de parceiros | Regras de território/produto/posição |
| BrandVerity | Compliance de busca paga e afiliados | Evidência com captura | Dossiê com SHA-256 + RFC 3161 |
| The Search Monitor | Monitoramento SERP global, inteligência de concorrentes | Biblioteca de criativos | Impacto financeiro com cenários e premissas explícitas |
| Adthena | Inteligência de busca (share of voice) | Visões de mercado/tendência | Foco em proteção + jurídico, não só SOV |
| Marcode | Proteção de marca (LatAm) | Contexto jurídico local | Score configurável e trilha de auditoria verificável |
Identidade visual própria ("Atalaia"); nenhum elemento visual copiado.
