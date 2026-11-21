// Exclusivamente para check-sprint15.ts: el proceso normal nunca carga este hook.
import { registerHooks } from 'node:module';
const original = new URL('../../src/server/registries/http.ts', import.meta.url).href;
const fixture = new URL('./fixture-http.ts', import.meta.url).href;
const service = new URL('../../src/server/registries/service.ts', import.meta.url).href;
const fixtureService = new URL('./fixture-service.mjs', import.meta.url).href;
if (!process.env.JAV_S15_FIXTURE_FILE) throw new Error('El loader fixture requiere un archivo de control explícito');
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  return resolved.url === original ? { ...resolved, url: fixture } : resolved.url === service ? { ...resolved, url: fixtureService } : resolved;
} });
