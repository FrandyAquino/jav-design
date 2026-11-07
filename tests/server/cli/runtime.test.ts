import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { allowedRequest, editorChromeArgs } from "../../../src/server/cli/browser.ts";
import { CliError } from "../../../src/server/cli/errors.ts";
import { decodeImage, pngSize, sniffImage } from "../../../src/server/cli/image.ts";
import { documentBytes, preflightDocument, stageProviders } from "../../../src/server/cli/run.ts";
import { freePort, runtimeLayout, serverEnv } from "../../../src/server/cli/runtime.ts";

const dirs = { root: "/t", docs: "/t/d", privateDir: "/t/p", fonts: "/t/f", models: "/t/m", skills: "/t/s" };

test("entorno del servidor: sin JAV_* ni NODE_OPTIONS del padre, todo aislado y servicios de red apagados", () => {
  const env = serverEnv(
    { PATH: "/bin", HOME: "/h", JAV_DOCS_DIR: "/real/documents", JAV_PRIVATE_DIR: "/real/private", JAV_OPENAI_API_KEY: "sk-SENTINEL", JAV_DEV: "1", JAV_EXPORT_SANDBOX: "0", NODE_OPTIONS: "--require /evil.js", ANTHROPIC_API_KEY: "kept-for-claude-login" },
    { port: 41000, instance: "jav-cli-x", dirs, layout: runtimeLayout(), offlineFonts: true },
  );
  assert.equal(env.JAV_DOCS_DIR, "/t/d");
  assert.equal(env.JAV_PRIVATE_DIR, "/t/p");
  assert.equal(env.JAV_FONTS_CACHE_DIR, "/t/f");
  assert.equal(env.JAV_SKILLS_DIR, "/t/s");
  assert.equal(env.JAV_MODELS_DIR, "/t/m");
  assert.equal(env.JAV_PORT, "41000");
  assert.equal(env.JAV_INSTANCE_ID, "jav-cli-x");
  assert.equal(env.JAV_WEB_IMPORT, "0");
  assert.equal(env.JAV_ASSETS, "0");
  assert.equal(env.JAV_SPAWN, "0");
  assert.equal(env.JAV_FONTS_OFFLINE, "1");
  assert.equal(env.JAV_DEV, undefined);
  assert.equal(env.JAV_EXPORT_SANDBOX, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.ok(!JSON.stringify(env).includes("sk-SENTINEL"));
  // La sesión con clave de Claude Code / Codex se conserva (el runner decide qué hereda cada agente).
  assert.equal(env.ANTHROPIC_API_KEY, "kept-for-claude-login");
});

test("puerto libre: nunca uno de los fijos de Jav", async () => {
  for (let i = 0; i < 5; i++) {
    const p = await freePort();
    assert.ok(p > 1024 && ![4573, 4574, 5173].includes(p));
  }
});

test("Chrome del editor: sandbox activo por defecto, CDP por pipe, solo el origen del servidor", () => {
  const args = editorChromeArgs("/prof", 1111, 2222, false);
  assert.ok(args.includes("--remote-debugging-pipe"));
  assert.ok(!args.some((a) => a.startsWith("--remote-debugging-port")));
  assert.ok(!args.includes("--no-sandbox"));
  assert.ok(!args.includes("--disable-web-security"));
  assert.ok(args.includes("--disable-extensions"));
  assert.ok(args.includes("--disable-background-networking"));
  assert.ok(args.includes("--proxy-server=http://127.0.0.1:1111"));
  assert.ok(args.includes("--proxy-bypass-list=<-loopback>;127.0.0.1:2222"));
  assert.ok(editorChromeArgs("/prof", 1, 2, true).includes("--no-sandbox"));
  const origin = "http://127.0.0.1:2222";
  assert.equal(allowedRequest("http://127.0.0.1:2222/assets/x.js", origin), true);
  assert.equal(allowedRequest("data:image/png;base64,AA", origin), true);
  assert.equal(allowedRequest("http://127.0.0.1:4573/api/rpc", origin), false);
  assert.equal(allowedRequest("http://localhost:2222/", origin), false);
  assert.equal(allowedRequest("https://fonts.googleapis.com/css", origin), false);
  assert.equal(allowedRequest("not a url", origin), false);
});

test("imágenes: la firma manda, no el mimeType", () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000140000000c8", "hex");
  assert.equal(sniffImage(png), "png");
  assert.deepEqual(pngSize(png), { width: 320, height: 200 });
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpeg");
  assert.equal(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "webp");
  assert.equal(sniffImage(Buffer.from("%PDF-1.4")), "pdf");
  assert.equal(sniffImage(Buffer.from("<svg")), null);
  assert.throws(() => decodeImage(png.toString("base64"), "jpeg"), (e: unknown) => e instanceof CliError && e.code === "render");
  assert.throws(() => decodeImage("", "png"), (e: unknown) => e instanceof CliError && e.code === "render");
  assert.throws(() => decodeImage("%%%", "png"), (e: unknown) => e instanceof CliError && e.code === "render");
  assert.throws(() => decodeImage(Buffer.from("%PDF-1.4 sin fin").toString("base64"), "pdf"), /incompleto/);
  assert.equal(decodeImage(png.toString("base64"), "png").length, png.length);
});

test("pre-validación del .jav: JSON, UTF-8 y esquema (código input) y salida revalidada", () => {
  const ok = preflightDocument(Buffer.from(JSON.stringify(blankDocument("Hola"))));
  assert.deepEqual(ok, { name: "Hola", pages: 1 });
  for (const bad of [Buffer.from("{"), Buffer.from([0xff, 0xfe]), Buffer.from("[]"), Buffer.from('{"format":"otro"}')]) {
    assert.throws(() => preflightDocument(bad), (e: unknown) => e instanceof CliError && e.code === "input");
  }
  const text = documentBytes(blankDocument("Salida")).toString("utf8");
  assert.ok(text.endsWith("}\n"));
  assert.equal(JSON.parse(text).name, "Salida");
  assert.throws(() => documentBytes({ format: "otro" } as never), (e: unknown) => e instanceof CliError && e.code === "agent");
});

test("perfiles por API: solo agent-providers.json, sin seguir enlaces, 0600 y acotado", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-clitest-prof-"));
  try {
    const src = join(dir, "agent-providers.json");
    const priv = join(dir, "priv");
    await (await import("node:fs/promises")).mkdir(priv, { mode: 0o700 });
    await writeFile(src, '{"profiles":[]}');
    await stageProviders(src, priv);
    const copied = join(priv, "agent-providers.json");
    assert.equal(await readFile(copied, "utf8"), '{"profiles":[]}');
    if (process.platform !== "win32") assert.equal((await stat(copied)).mode & 0o777, 0o600);
    const link = join(dir, "link.json");
    await symlink(src, link);
    await assert.rejects(stageProviders(link, join(dir)), (e: unknown) => e instanceof CliError && e.code === "provider" && /enlace simbólico/.test(e.message));
    await assert.rejects(stageProviders(join(dir, "nope.json"), priv), (e: unknown) => e instanceof CliError && e.code === "provider");
    await writeFile(join(dir, "big.json"), Buffer.alloc(70 * 1024, 32));
    await assert.rejects(stageProviders(join(dir, "big.json"), join(dir)), (e: unknown) => e instanceof CliError && /64 KiB/.test(e.message));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
