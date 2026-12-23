import { prepareRegistryRuntimeResources, registryTailwindBase, registryFontCss, REGISTRY_RUNTIME_PACKAGES } from '../src/server/registries/runtimeResources.ts';
import { cp, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { trustedReactBundle } from "../src/server/code/compiler.ts";

/** Portable compiler assets live outside ASAR and need no native executable per target architecture. */
export async function packageCodeRuntime(serverDir: string): Promise<void> {
  const require = createRequire(import.meta.url);
  const compiler = dirname(require.resolve("esbuild-wasm/package.json"));
  await mkdir(serverDir, { recursive: true });
  await cp(new URL("../src/server/export/reference-images/", import.meta.url), join(serverDir, "reference-images"), { recursive: true });
  await cp(compiler, join(serverDir, "node_modules", "esbuild-wasm"), { recursive: true });
  await writeFile(join(serverDir, "code-react.js"), await trustedReactBundle());
}

/** La preparación de paquetes fijados es explícita durante distribución, no en pruebas del compilador de código. */
export async function packageRegistryRuntime(serverDir: string): Promise<void> {
  const require = createRequire(import.meta.url);
  await mkdir(serverDir, { recursive: true });
  const tailwind = dirname(require.resolve('tailwindcss/package.json'));
  await cp(tailwind, join(serverDir, 'node_modules', 'tailwindcss'), { recursive: true });
  await writeFile(join(serverDir, 'registry-tailwind.css'), await registryTailwindBase());
  await writeFile(join(serverDir, 'registry-font.css'), await registryFontCss());
  const resources = await prepareRegistryRuntimeResources(Object.keys(REGISTRY_RUNTIME_PACKAGES), AbortSignal.timeout(120_000));
  try { await writeFile(join(serverDir, 'registry-runtime.js'), resources.trusted); }
  finally { await resources.dispose(); }
}
