/** Comprueba los recursos distribuidos fuera del repo, sin npm/red en el proceso de conversión. */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const dir = await mkdtemp(join(tmpdir(), 'jav-registry-package-'));
try {
  const graph = { roots: ['https://fixture.example/card.json'], hash: 'a'.repeat(64), warnings: [], items: [{ url: 'https://fixture.example/card.json', hash: 'b'.repeat(64), dependencyHash: 'c'.repeat(64), dependencyUrls: [], item: { name: 'card', type: 'registry:ui', files: [{ path: 'card.tsx', type: 'registry:ui', content: 'export default function Card(){return <div style={{width:208,height:48,fontFamily:"Inter",background:"#eff6ff"}}>Portable editable</div>}' }] } }] };
  const source = `import {convertRegistryGraph} from './src/server/registries/converter.ts';const kit=await convertRegistryGraph(${JSON.stringify(graph)},{signal:AbortSignal.timeout(30000)});console.log(JSON.stringify({compatibility:kit.items[0].compatibility,nodes:kit.items[0].coverage.nativeNodes,texts:kit.items[0].coverage.nativeTexts,reasons:kit.items[0].reasons,converterVersion:kit.converterVersion}));`;
  const output = await build({ stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' }, write: false, bundle: true, platform: 'node', format: 'esm', external: ['esbuild', 'esbuild-wasm'], logLevel: 'silent', banner: { js: 'import {createRequire as registryCreateRequire} from "node:module";const require=registryCreateRequire(import.meta.url);' } });
  await writeFile(join(dir, 'server.mjs'), output.outputFiles[0]!.text);
  for (const file of ['code-react.js', 'registry-runtime.js', 'registry-tailwind.css', 'registry-font.css', 'node_modules']) await cp(join('build/cli/server', file), join(dir, file), { recursive: true });
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, [join(dir, 'server.mjs')], { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir, NODE_PATH: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '', errors = ''; const timer = setTimeout(() => { child.kill('SIGTERM'); }, 45_000);
    child.stdout.on('data', b => { text += String(b); }); child.stderr.on('data', b => { errors += String(b); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve(text) : reject(new Error(`El paquete falló (${code}): ${errors.slice(0, 1000)}`)); });
  });
  const result = JSON.parse(stdout) as { compatibility: string; nodes: number; texts: number };
  assert.equal(result.compatibility, 'compatible'); assert.ok(result.nodes >= 2); assert.ok(result.texts >= 1);
  console.log(JSON.stringify({ ok: true, scope: 'Packaged runtime resources outside repository; Node and Chrome, not Electron acceptance', ...result }, null, 2));
} finally { await rm(dir, { recursive: true, force: true }); }
