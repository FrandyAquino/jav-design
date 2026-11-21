/** Fixtures exactos de tres proveedores; compilación y Chrome reales, sin diseños ni modelos. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRegistryResolver } from '../src/server/registries/resolver.ts';
import { convertRegistryGraph } from '../src/server/registries/converter.ts';
import { walk } from '../src/core/model/tree.ts';
import { libraryUnits } from '../src/core/library/shared.ts';
const files: Record<string, string> = {
  'https://ui.shadcn.com/r/styles/new-york-v4/button.json': 'official/button.json',
  'https://ui.shadcn.com/r/styles/new-york-v4/badge.json': 'official/badge.json',
  'https://www.kibo-ui.com/r/announcement.json': 'kibo/announcement.json',
  'https://magicui.design/r/shimmer-button.json': 'magicui/shimmer-button.json',
};
const resolver = createRegistryResolver({ origins: () => [], http: { async request(input) {
  const url = String(input.url), path = files[url]; if (!path) throw new Error('Dependencia fuera del fixture declarado.');
  return { url, status: 200, contentType: 'application/json', body: await readFile(new URL('../tests/fixtures/registries/' + path, import.meta.url)) };
} } });
const results = [];
for (const url of Object.keys(files).filter(url => !url.endsWith('/badge.json'))) {
  const graph = await resolver.resolve([url]);
  const kit = await convertRegistryGraph(graph, { signal: AbortSignal.timeout(180_000) });
  const item = kit.items[0]!; assert.notEqual(item.compatibility, 'unsupported', item.reasons.join('; '));
  let nodes = 0, texts = 0, variants = 0;
  for (const page of kit.document.pages) walk(page.children, node => { nodes++; if (node.type === 'text') texts++; if (node.variant) variants++; });
  assert.ok(nodes > 1 && texts > 0); assert.ok(libraryUnits(kit.document).length > 0);
  if (url.endsWith('/button.json')) assert.equal(variants, 48);
  results.push({ url, graphHash: graph.hash, converterVersion: kit.converterVersion, compatibility: item.compatibility, reasons: item.reasons, documentNodes: nodes, nativeTexts: texts, variants, variables: Object.keys(kit.document.variables).length, libraryUnits: libraryUnits(kit.document).length });
}
console.log(JSON.stringify({ ok: true, checkedAt: new Date().toISOString(), scope: 'Exact provider JSON fixtures; real isolated compilation and Chrome; no model or Electron acceptance', results }, null, 2));
