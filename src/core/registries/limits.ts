/** Presupuestos por trabajo; no convierten una biblioteca truncada en completa. */
export const REGISTRY_LIMITS = {
  origins: 32, url: 2048, catalogItems: 1024, catalogPages: 16, graphItems: 64, depth: 16,
  files: 64, fileChars: 262144, responseBytes: 2 * 1024 * 1024, totalBytes: 16 * 1024 * 1024,
  requestMs: 10000, dnsMs: 3000, jobMs: 60000, redirects: 3, cacheEntries: 64,
} as const;
export class RegistryError extends Error {
  constructor(message: string) { super(message); this.name = 'RegistryError'; }
}
