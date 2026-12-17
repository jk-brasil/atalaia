export type Device = "desktop" | "mobile";

export interface SerpQuery {
  term: string;
  device: Device;
  location: { ibge: number; name: string; uf: string; lat: number; lon: number; stateName?: string };
  language?: string; // pt-BR
  wantScreenshot: boolean;
}

export interface ObservedAd {
  position: number;           // posição absoluta entre patrocinados (1 = primeiro)
  block: "top" | "bottom" | "other";
  title: string;
  description: string;
  displayUrl: string;
  domain: string | null;
  targetUrl?: string | null;
  advertiserName?: string | null; // "Patrocinado por X" quando o fornecedor informa
  extensions?: any[];
  rect?: { x: number; y: number; width: number; height: number } | null; // coordenadas na captura original
}

export interface SerpResult {
  provider: string;
  requestId: string;
  observedLocation: string | null; // localização efetivamente reportada pelo fornecedor
  egressIp?: string | null;
  ads: ObservedAd[];
  organicDomains: { position: number; domain: string }[];
  rawJson: any;
  rawHtml?: string | null;
  screenshot?: { data: Buffer; mime: string; original: boolean; note?: string } | null;
  cost: number; // USD estimado da requisição
  synthetic?: boolean; // somente provedor de demonstração
}

export interface SerpProvider {
  id: string;
  label: string;
  configured(): boolean;
  capabilities: {
    cityLevel: boolean; mobile: boolean; originalScreenshot: boolean; rawHtml: boolean; adRects: boolean; notes: string;
  };
  search(q: SerpQuery): Promise<SerpResult>;
}

export class ProviderError extends Error {
  constructor(message: string, public retryable = true, public status?: number) { super(message); }
}
