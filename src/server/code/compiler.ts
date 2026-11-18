import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CODE_LIMITS } from "../../core/model/codeLayer.ts";

let trusted: Promise<string> | undefined;
/** Trusted project dependencies only. Packaged servers ship this bundle beside server.mjs. */
export function trustedReactBundle(): Promise<string> {
  return trusted ??= (async () => {
    try { return await readFile(new URL("./code-react.js", import.meta.url), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const { build } = await import("esbuild");
    const result = await build({
      stdin: { contents: 'import * as React from "react"; import * as DOM from "react-dom/client"; import * as JSX from "react/jsx-runtime"; globalThis.__JAV_REACT__=React;globalThis.__JAV_DOM__=DOM;globalThis.__JAV_JSX__=JSX;', resolveDir: fileURLToPath(new URL("../../../", import.meta.url)) },
      bundle: true, write: false, platform: "browser", format: "iife", minify: true,
      define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
    });
    return result.outputFiles[0]!.text;
  })();
}

export async function compileCode(source: string): Promise<string> {
  if (!source || source.length > CODE_LIMITS.sourceChars) throw new Error("code: source inválido");
  try {
    const { build: compile } = await import("esbuild-wasm");
    const result = await compile({
      stdin: { contents: source, loader: "tsx", sourcefile: "component.tsx", resolveDir: "/" },
      bundle: true, write: false, platform: "browser", format: "iife", globalName: "__JAV_MODULE__",
      jsx: "automatic", logLevel: "silent", sourcemap: false,
      tsconfigRaw: {},
      plugins: [{ name: "closed-imports", setup(builder) {
        builder.onResolve({ filter: /.*/ }, args => {
          if (args.path !== "react" && args.path !== "react/jsx-runtime") return { errors: [{ text: "code: importación no permitida" }] };
          return { path: args.path, namespace: "jav-trusted-shim" };
        });
        builder.onLoad({ filter: /.*/, namespace: "jav-trusted-shim" }, args => ({
          contents: args.path === "react" ? "module.exports=globalThis.__JAV_REACT__;" : "module.exports=globalThis.__JAV_JSX__;", loader: "js",
        }));
      } }],
    });
    return result.outputFiles[0]!.text;
  } catch { throw new Error("code: compilación fallida; sintaxis o importación no permitida (solo react y react/jsx-runtime)"); }
}
