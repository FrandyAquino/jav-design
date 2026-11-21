/** Transporte exclusivo del harness: no se importa desde producción. El renderer y el conversor siguen siendo reales. */
import { readFile } from 'node:fs/promises';
import type { RegistryHttp } from '../../src/server/registries/http.ts';
export function createRegistryHttp(): RegistryHttp {
  return { async request(input) {
    input.signal?.throwIfAborted();
    const file = process.env.JAV_S15_FIXTURE_FILE;
    if (!file) throw new Error('Falta archivo de control del proveedor fixture');
    const state = JSON.parse(await readFile(file, 'utf8')) as { revision: number; unavailable?: boolean };
    if (state.unavailable) throw new Error('Proveedor fixture no disponible');
    const url = String(input.url);
    if (!['https://registry-fixture.example/r/registry.json', 'https://registry-fixture.example/r/card.json'].includes(url)) throw new Error('URL fuera del fixture de aceptación');
    const title = `Registry revisión ${state.revision}`;
    const item = { name: 'card', title: 'Tarjeta de aceptación', type: 'registry:ui', author: 'Jav QA', license: 'MIT', files: [{ path: 'ui/card.tsx', type: 'registry:ui', content: `export function FixtureCard(){return <div style={{width:320,height:160,padding:20,backgroundColor:'#eff6ff',borderRadius:12}}><h2 style={{margin:0,fontFamily:'Inter',fontSize:24,lineHeight:'32px',color:'#1e3a8a'}}>${title}</h2><p style={{margin:'12px 0 0',fontFamily:'Inter',fontSize:16,lineHeight:'24px',color:'#334155'}}>Capas nativas editables</p></div>}` }] };
    const payload = url.endsWith('/registry.json') ? { name: 'Registry de aceptación', homepage: 'https://registry-fixture.example', items: [item] } : item;
    const etag = `"revision-${state.revision}"`;
    return { url, status: input.etag === etag ? 304 : 200, body: input.etag === etag ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(payload)), etag, contentType: 'application/json' };
  } };
}
