import { demo } from "./demo.ts";
import { assisted } from "./assisted.ts";
import { dataforseo, serpapi, brightdata } from "./real.ts";
import type { SerpProvider } from "./types.ts";

export const PROVIDERS: Record<string, SerpProvider> = { dataforseo, serpapi, brightdata, assistida: assisted, demo };
export function getProvider(id: string): SerpProvider {
  const p = PROVIDERS[id];
  if (!p) throw new Error(`Fornecedor desconhecido: ${id}`);
  return p;
}
export const FREE_PROVIDERS = new Set(["demo", "assistida"]);
/** Fornecedores pagos com plano gratuito utilizável sob o modo sem custo (com trava de cota). */
export const FREE_TIER_PROVIDERS = new Set(["serpapi"]);
export const isPaidProvider = (id: string) => !FREE_PROVIDERS.has(id);
export function providerStatus() {
  return Object.values(PROVIDERS).map((p) => ({ id: p.id, label: p.label, configured: p.configured(), capabilities: p.capabilities, paid: isPaidProvider(p.id), freeTier: FREE_TIER_PROVIDERS.has(p.id) }));
}
