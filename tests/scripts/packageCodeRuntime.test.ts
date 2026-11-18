import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { build } from "esbuild";
import { packageCodeRuntime } from "../../scripts/package-code-runtime.ts";

test("packaged compiler runs outside the repository with portable WASM and bundled React", { timeout: 30000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-code-package-"));
  try {
    await packageCodeRuntime(dir);
    assert.match(await readFile(join(dir, "code-react.js"), "utf8"), /__JAV_REACT__/);
    const compiled = await build({
      stdin: { contents: 'import { compileCode,trustedReactBundle } from "./src/server/code/compiler.ts"; console.log((await compileCode("export default ()=> <button>Ok</button>")).includes("__JAV_MODULE__")); console.log((await trustedReactBundle()).includes("__JAV_REACT__"));', resolveDir: process.cwd(), loader: "ts" },
      write: false, bundle: true, platform: "node", format: "esm", external: ["esbuild", "esbuild-wasm"],
      banner: { js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);' },
    });
    await writeFile(join(dir, "server.mjs"), compiled.outputFiles[0]!.text);
    const result = await promisify(execFile)(process.execPath, [join(dir, "server.mjs")], { cwd: dir, env: { PATH: process.env.PATH, NODE_PATH: "" }, timeout: 20000 });
    assert.equal(result.stdout.trim(), "true\ntrue");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
