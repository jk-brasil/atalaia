import type { SerpProvider } from "./types.ts";
import { ProviderError } from "./types.ts";

/** Coleta assistida: a busca é feita por uma pessoa, no próprio navegador, e enviada pela extensão Atalaia
 * ou por upload manual (ex.: ferramenta gratuita "Visualização e diagnóstico de anúncios" do Google Ads).
 * Não há automação de buscas: este fornecedor nunca consulta o Google por conta própria. */
export const assisted: SerpProvider = {
  id: "assistida",
  label: "Coleta assistida (navegador do colaborador)",
  configured: () => true,
  capabilities: {
    cityLevel: false, mobile: true, originalScreenshot: true, rawHtml: true, adRects: true,
    notes: "Sem custo de fornecedor. A localização é a real do colaborador (IP/dispositivo) e é registrada como declarada; o rodapé do Google, quando disponível, é guardado como localização observada. Volume limitado ao tempo das pessoas; cobertura restrita às cidades onde há colaboradores.",
  },
  async search() {
    throw new ProviderError("Coleta assistida não executa buscas automáticas: use a extensão ou o envio manual de capturas.", false);
  },
};
