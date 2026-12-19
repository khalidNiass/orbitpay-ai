/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STELLAR_USDC_ISSUER?: string;
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
