/** Lectura pública acotada: no abre el editor ni instala componentes o ejecuta modelos. */
import { createRegistryHttp } from '../src/server/registries/http.ts';
import { createRegistryResolver } from '../src/server/registries/resolver.ts';
const resolver = createRegistryResolver({ http: createRegistryHttp({ javPorts: () => [] }), origins: () => [] });
const sources = [
  { name: 'shadcn', catalog: 'https://ui.shadcn.com/r/styles/new-york-v4/registry.json', item: 'https://ui.shadcn.com/r/styles/new-york-v4/button.json' },
  { name: 'Kibo', catalog: 'https://www.kibo-ui.com/r/registry.json', item: 'https://www.kibo-ui.com/r/announcement.json' },
  { name: 'MagicUI', catalog: 'https://magicui.design/r/registry.json', item: 'https://magicui.design/r/shimmer-button.json' },
];
const results = [];
for (const source of sources) {
  const catalog = await resolver.catalog(source.catalog, AbortSignal.timeout(30_000));
  const graph = await resolver.resolve([source.item], AbortSignal.timeout(30_000));
  results.push({ ...source, items: catalog.items.length, individual: catalog.individual, graphHash: graph.hash, dependencies: graph.items.map(item => ({ url: item.url, hash: item.hash, dependencyHash: item.dependencyHash })) });
}
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), scope: 'Public HTTPS reads; no conversion, model or native acceptance', results }, null, 2));
