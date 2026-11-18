import { cp, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { trustedReactBundle } from "../src/server/code/compiler.ts";

/** Portable compiler assets live outside ASAR and need no native executable per target architecture. */
export async function packageCodeRuntime(serverDir: string): Promise<void> {
  const require = createRequire(import.meta.url);
  const compiler = dirname(require.resolve("esbuild-wasm/package.json"));
  await mkdir(serverDir, { recursive: true });
  await cp(compiler, join(serverDir, "node_modules", "esbuild-wasm"), { recursive: true });
  await writeFile(join(serverDir, "code-react.js"), await trustedReactBundle());
}
