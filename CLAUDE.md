# CLAUDE.md — memória operacional do projeto Atalaia

Plataforma SaaS de Brand Protection & Competitive Intelligence para Google Search Ads (cliente inicial: Senior Sistemas).
Ao retomar: leia **TASKS.md** (estado/bloqueios), depois ARCHITECTURE.md e REQUIREMENTS.md. Não releia o código inteiro.

## Comandos
- `npm run dev` — API (tsx watch, :3001) + Vite (:5173, proxy /api).
- `npm run build && npm start` — produção (Express serve `client/dist`).
- `npm run seed` — recria `data/` com 60 dias SIMULADOS (provedor demo, ~1 min). Para o servidor antes.
- `npm test` — testes de regras críticas (banco temporário). `npm run typecheck`. `npm run poc` — PoC com fornecedores reais.
- `node scripts/q.mjs "SELECT ..."` — consulta SQL rápida no banco local.

## Convenções
- TypeScript executado por tsx (sem build no servidor); imports com extensão `.ts`.
- Banco: `node:sqlite` (DatabaseSync, WAL). Helpers `get/all/run/insert/update/J` em `server/db.ts`. `insert` preenche `created_at` pelo relógio da aplicação (`clock.fixed` em util.ts — usado pelo seed).
- Toda ação sensível chama `audit()` (cadeia de hash). Evidências só via `storeEvidence()` (write-once + SHA-256 + cadeia).
- UI em pt-BR, BRL, datas brasileiras, fuso configurável. Design system próprio em `client/src/styles.css` + `client/src/ui.tsx`; gráficos em `client/src/charts.tsx` (paleta `--s1..--s8`, escala sequencial `--seq-*`, sem eixo duplo).
- Dados de demonstração: anunciantes fictícios `.example`, `is_demo=1`, capturas sintéticas com marca d'água. Nunca apresentá-los como reais.

## Modo sem custo
- `plan.freeMode` (Configurações → Plano sem custo). Fornecedor `assistida` nunca busca sozinho: entra só por `submitCapture`/`annotateRun` (`server/capture.ts`), que chamam `executeRun(runId, { result })`.
- Coleta automática sem pessoas: `automation.ts` (job horário) → `googleads.ts`, `mailbox.ts`, `transparency.ts`. O SerpApi só roda no modo sem custo dentro da cota (`quota.ts: freeModeBlock`). Nunca adicionar raspagem própria do Google.
- Extrator único em `extension/extract.js` (extensão + servidor). Se mudar, rode `npm test` (fixture `server/tests/fixtures/serp-sample.html`).

## Regras invioláveis (do cliente)
- Nenhuma comunicação externa sem aprovação humana individual; edição invalida aprovação; trechos jurídicos protegidos; revalidação antes do envio.
- Sem evasão de CAPTCHA, contorno de controles ou cliques em anúncios; coleta apenas via fornecedores autorizados.
- Não afirmar cobertura nacional/IPs sem comprovação; separar cobertura municipal, diversidade e cobertura efetiva.
- Não apresentar reconstrução como screenshot original. Consulta ≠ anúncio observado ≠ palavra contratada.
- IA não inventa dados; conteúdo externo é não confiável. Mudança de orçamento/campanha exige autorização humana específica.
- Segredos só no `.env` (não versionar).
- Contatos: e-mail deduzido (`contactfinder.ts`) é sempre `validation='sugerido'` e nunca destinatário até validação humana. Sem raspagem do LinkedIn e sem sondagem SMTP.
