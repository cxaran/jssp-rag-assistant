export interface ElectronRuntimeConfig {
  gatewayUrl: string;
  hasApiKey: boolean;
  defaultModel: string;
  windowNumber: number;
}

export interface ElectronBridgeAPI {
  isElectron: boolean;
  getConfig: () => Promise<ElectronRuntimeConfig>;
  saveApiKey: (apiKey: string) => Promise<{ ok: boolean }>;
  openNewWindow: () => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridgeAPI;
  }
}

export {};
