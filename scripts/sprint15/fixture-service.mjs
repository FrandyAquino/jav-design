// Diagnóstico solo del harness; datos sintéticos y entorno sin credenciales.
import { RegistryService as Service } from '../../src/server/registries/service.ts?fixture-original';
export class RegistryService extends Service {
  async prepare(...args) {
    try { return await super.prepare(...args); }
    catch (error) { console.error('[s15-fixture-prepare]', error); throw error; }
  }
  async check(...args) {
    try { return await super.check(...args); }
    catch (error) { console.error('[s15-fixture-check]', error); throw error; }
  }
}
