# Atalaia — Brand Protection & Competitive Intelligence

Monitoramento de brand bidding, proteção de marca, inteligência competitiva e impacto financeiro em Google Search Ads.

## Requisitos
Node.js 22+ (usa `node:sqlite`). Chromium opcional (renderização de HTML/recortes de evidência via Playwright).

## Executar
```bash
npm install
cp .env.example .env        # ajuste ADMIN_PASSWORD e as credenciais disponíveis
npm run seed                # opcional: 60 dias de dados SIMULADOS para demonstração
npm run dev                 # http://localhost:5173  (API em :3001)
# produção
npm run build && npm start  # http://localhost:3001
```
Outros: `npm test` · `npm run typecheck` · `npm run poc` (PoC com fornecedores reais).

## Acessos de demonstração (após `npm run seed`)
| Perfil | E-mail | Senha |
|---|---|---|
| Administrador | valor de `ADMIN_EMAIL` (padrão admin@atalaia.local) | valor de `ADMIN_PASSWORD` |
| Marketing | marketing@atalaia.local | `DEMO_PASSWORD` (padrão atalaia-demo) |
| Jurídico | juridico@atalaia.local | idem |
| Analista | analista@atalaia.local | idem |

Os dados do seed são **fictícios** (anunciantes `.example`, capturas sintéticas com marca d'água) e aparecem com o aviso "Dados de demonstração".

## Variáveis de ambiente
Ver `.env.example`. Principais: fornecedores SERP (`DATAFORSEO_*`, `SERPAPI_KEY`, `BRIGHTDATA_*`), `SMTP_URL`/`SMTP_FROM`/`DELIVERY_MODE`, `TSA_URL`, `ANTHROPIC_API_KEY`/`AI_MODEL`, webhooks (`TEAMS_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`, `WHATSAPP_*`), `DATA_DIR`, `DISABLE_SCHEDULER`.

## Modo sem integrações pagas
Configurações → **Plano sem custo** → Ativar. Com o modo ativo, a plataforma nunca aciona fornecedores SERP pagos, a API de IA nem o WhatsApp Business.
- **Coleta assistida** (menu Monitoramento): colaboradores pesquisam no próprio navegador e registram a página com a extensão **Atalaia Coletor** (pasta `extension/`, ou baixe o .zip na aba *Extensão e tokens*), ou enviam a imagem manualmente. A ferramenta gratuita *Visualização e diagnóstico de anúncios* do Google Ads permite escolher cidade e dispositivo sem gerar impressões.
- **Leilão (Google Ads)** (Inteligência competitiva): importe o CSV de *Informações do leilão* da campanha de marca (dado oficial da própria conta).
- E-mail pelo SMTP corporativo, carimbo pela FreeTSA, alertas por Teams/webhook, IA por motores locais.
- Carregar a extensão: `chrome://extensions` → Modo do desenvolvedor → *Carregar sem compactação* → pasta `extension/`. Depois informe nas opções o endereço do portal, o token pessoal e a cidade.
- Demonstração isolada sobre um banco já semeado: `npx tsx server/seed-free.ts`.

### Coleta automática sem custo (Monitoramento → Fontes automáticas)
Depois de configuradas, as fontes rodam sozinhas pelo agendador:
1. **API do Google Ads** (gratuita): preencha `GOOGLE_ADS_*` no `.env`. O token de desenvolvedor é solicitado na Central de API da conta administradora (MCC) e precisa ser aprovado pelo Google. O OAuth usa um projeto no Google Cloud. Sincroniza IS, IS perdida, CPC e custos por dia, hora e cidade a cada 6 h e alimenta o Financeiro.
2. **Relatório de leilão por e-mail**: no Google Ads, agende *Informações do leilão* (campanha de marca, semanal, CSV) para uma caixa dedicada e preencha `IMAP_*`. A plataforma lê a caixa a cada hora e importa os relatórios.
3. **SerpApi no plano gratuito**: crie uma conta gratuita, preencha `SERPAPI_KEY`, ative o *Plano sem custo* e clique em **Criar monitor automático gratuito**. A plataforma nunca ultrapassa a cota (padrão de 250 buscas/mês, com 15% reservados para o Centro de Transparência).

## Documentação
- `ARCHITECTURE.md` — arquitetura, fornecedores, dimensionamento, escala, benchmark.
- `REQUIREMENTS.md` — rastreabilidade dos requisitos.
- `TASKS.md` — progresso e bloqueios.
- `CLAUDE.md` — convenções para manutenção assistida.

## Princípios
Coleta apenas por fornecedores autorizados (sem evasão de CAPTCHA, sem cliques em anúncios); nenhuma comunicação externa sem aprovação humana individual; evidências imutáveis com SHA-256 e cadeia de custódia; estimativas sempre separadas de dados observados e oficiais.
