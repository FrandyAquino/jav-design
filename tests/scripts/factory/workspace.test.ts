import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { candidate, isSecretPath, live, patch } from "../../../scripts/factory/workspace.ts";

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo(): { dir: string; base: string } {
  const dir = mkdtempSync(join(tmpdir(), "jav-factory-ws-"));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  mkdirSync(join(dir, "src", "server"), { recursive: true });
  writeFileSync(join(dir, "src", "server", "x.ts"), "export const x = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  return { dir, base: execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim() };
}

test("el candidato cambia con cualquier edición, también en archivos sin seguimiento", () => {
  const { dir } = repo();
  const clean = candidate(dir);
  assert.ok(!clean.includes("+"));
  writeFileSync(join(dir, "nuevo.ts"), "a");
  const a = candidate(dir);
  writeFileSync(join(dir, "nuevo.ts"), "b");
  const b = candidate(dir);
  assert.notEqual(a, clean);
  assert.notEqual(a, b);
});

test("renombrados y rutas no ASCII conservan la ruta de origen para la política", () => {
  const { dir, base } = repo();
  execFileSync("git", ["mv", "src/server/x.ts", "src/editor-x.ts"], { cwd: dir });
  writeFileSync(join(dir, "src", "server", "café.ts"), "x");
  const files = live(dir, base).files;
  assert.ok(files.includes("src/server/x.ts"), files.join());
  assert.ok(files.includes("src/server/café.ts"), files.join());
});

test("el parche nunca incluye archivos que parecen secretos", () => {
  const { dir, base } = repo();
  writeFileSync(join(dir, ".env.local"), "TOKEN=1");
  writeFileSync(join(dir, "ok.ts"), "x");
  const diff = patch(dir, base);
  assert.ok(diff.includes("ok.ts"));
  assert.ok(!diff.includes(".env.local"));
  assert.ok(isSecretPath("certs/server.pem") && !isSecretPath("src/env.ts"));
  renameSync(join(dir, "ok.ts"), join(dir, "ok2.ts"));
});

test("un agente sin tools: o con lista YAML cuenta como editor", async () => {
  const { agentInfo } = await import("../../../scripts/factory/workspace.ts");
  const { dir } = repo();
  mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
  writeFileSync(join(dir, ".claude", "agents", "vacio.md"), "---\nname: vacio\ntools:\nmodel: opus\n---\n");
  writeFileSync(join(dir, ".claude", "agents", "lista.md"), "---\nname: lista\ntools:\n  - Read\n  - Edit\n---\n");
  writeFileSync(join(dir, ".claude", "agents", "lector.md"), "---\nname: lector\ntools: Read, Grep\n---\n");
  writeFileSync(join(dir, ".claude", "agents", "corchetes.md"), '---\nname: corchetes\ntools: [Read, "Edit"]\n---\n');
  assert.equal(agentInfo(dir, "corchetes")!.readOnly, false);
  assert.equal(agentInfo(dir, "vacio")!.readOnly, false);
  assert.equal(agentInfo(dir, "lista")!.readOnly, false);
  assert.equal(agentInfo(dir, "lector")!.readOnly, true);
});

test("la huella de reglas de HEAD no incluye cambios sin confirmar en AGENTS.md", async () => {
  const { brainSnapshot } = await import("../../../scripts/factory/workspace.ts");
  const { dir } = repo();
  writeFileSync(join(dir, "AGENTS.md"), "# reglas\n");
  execFileSync("git", ["add", "AGENTS.md"], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "reglas"], { cwd: dir });
  assert.equal(brainSnapshot(dir, "HEAD"), brainSnapshot(dir));
  writeFileSync(join(dir, "AGENTS.md"), "# reglas relajadas\n");
  assert.notEqual(brainSnapshot(dir, "HEAD"), brainSnapshot(dir));
});

test("package.json, los ayudantes de pruebas y las pruebas de la fábrica forman parte de las reglas", async () => {
  const { brainSnapshot } = await import("../../../scripts/factory/workspace.ts");
  const { dir } = repo();
  const base = brainSnapshot(dir);
  for (const [file, content] of [["package.json", '{"scripts":{"test":"true"}}\n'], ["tests/helpers/freeze.ts", "export {};\n"], ["tests/scripts/factory/policy.test.ts", "export {};\n"]] as const) {
    const before = brainSnapshot(dir);
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), content);
    assert.notEqual(brainSnapshot(dir), before, file);
  }
  // Una prueba cualquiera del producto no cambia las reglas.
  const rules = brainSnapshot(dir);
  mkdirSync(join(dir, "tests", "core"), { recursive: true });
  writeFileSync(join(dir, "tests", "core", "x.test.ts"), "export {};\n");
  assert.equal(brainSnapshot(dir), rules);
  assert.notEqual(rules, base);
});

test("las comprobaciones y los revisores no heredan credenciales del entorno", async () => {
  const { childEnv } = await import("../../../scripts/factory/checks.ts");
  const { reviewerEnv } = await import("../../../scripts/factory/reviewers.ts");
  const saved = { ...process.env };
  Object.assign(process.env, { AWS_SECRET_ACCESS_KEY: "x", GITHUB_TOKEN: "x", SSH_AUTH_SOCK: "/tmp/s", OPENAI_API_KEY: "k", HTTPS_PROXY: "http://p", CLAUDE_CODE_OAUTH_TOKEN: "o" });
  try {
    const env = childEnv();
    assert.ok(env.PATH && env.HOME);
    assert.equal(env.HTTPS_PROXY, "http://p");
    for (const k of ["AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN", "SSH_AUTH_SOCK", "OPENAI_API_KEY"]) assert.equal(env[k], undefined, k);
    // Cada CLI solo ve su propia autenticación.
    assert.equal(reviewerEnv("codex").OPENAI_API_KEY, "k");
    assert.equal(reviewerEnv("claude").OPENAI_API_KEY, undefined);
    assert.equal(reviewerEnv("codex").GITHUB_TOKEN, undefined);
    assert.equal(reviewerEnv("claude").CLAUDE_CODE_OAUTH_TOKEN, "o");
    // AWS solo pasa a Claude si va por Bedrock.
    assert.equal(reviewerEnv("claude").AWS_SECRET_ACCESS_KEY, undefined);
    for (const off of ["0", "false", "no"]) {
      process.env.CLAUDE_CODE_USE_BEDROCK = off;
      assert.equal(reviewerEnv("claude").AWS_SECRET_ACCESS_KEY, undefined, off);
    }
    process.env.CLAUDE_CODE_USE_BEDROCK = "TRUE";
    assert.equal(reviewerEnv("claude").AWS_SECRET_ACCESS_KEY, "x");
    delete process.env.CLAUDE_CODE_USE_BEDROCK;
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/g.json";
    assert.equal(reviewerEnv("claude").GOOGLE_APPLICATION_CREDENTIALS, undefined);
    process.env.CLAUDE_CODE_USE_VERTEX = "true";
    assert.equal(reviewerEnv("claude").GOOGLE_APPLICATION_CREDENTIALS, "/g.json");
    process.env.CLAUDE_CODE_USE_BEDROCK = "1";
    assert.equal(reviewerEnv("claude").AWS_SECRET_ACCESS_KEY, "x");
    assert.equal(reviewerEnv("codex").AWS_SECRET_ACCESS_KEY, undefined);
  } finally {
    process.env = saved;
  }
});

test("fuera de las pruebas no se acepta un proveedor dentro del repo o en un directorio temporal", async () => {
  const { resolveProvider } = await import("../../../scripts/factory/reviewers.ts");
  const { dir } = repo();
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\n", { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  try {
    const res = await resolveProvider("claude", dir);
    assert.ok("error" in res && /no se lanza/.test(res.error), JSON.stringify(res));
    const forTests = await resolveProvider("claude", dir, bin);
    assert.ok("sha256" in forTests && forTests.sha256.length === 64);
  } finally {
    process.env.PATH = saved;
  }
});

test("agentInfo da el cuerpo sin frontmatter y las skills que existen", async () => {
  const { agentInfo } = await import("../../../scripts/factory/workspace.ts");
  const { dir } = repo();
  mkdirSync(join(dir, ".claude", "agents"), { recursive: true });
  mkdirSync(join(dir, ".claude", "skills", "regla"), { recursive: true });
  writeFileSync(join(dir, ".claude", "skills", "regla", "SKILL.md"), "---\nname: regla\n---\nChecklist de regla");
  writeFileSync(join(dir, ".claude", "agents", "rev.md"), "---\nname: rev\ntools: Read\nskills:\n  - regla\n  - inexistente\n---\nEres el revisor.\n");
  const info = agentInfo(dir, "rev")!;
  assert.equal(info.body.trim(), "Eres el revisor.");
  assert.deepEqual(info.skills.map((s) => [s.name, s.body.trim()]), [["regla", "Checklist de regla"]]);
  writeFileSync(join(dir, ".claude", "agents", "sin.md"), "---\nname: sin\ntools: Read\n---\nCuerpo");
  assert.deepEqual(agentInfo(dir, "sin")!.skills, []);
});

test("findBinary salta un directorio o un archivo no ejecutable con el nombre del CLI", async () => {
  const { findBinary } = await import("../../../scripts/factory/reviewers.ts");
  const { dir } = repo();
  const a = join(dir, "a");
  const b = join(dir, "b");
  const c = join(dir, "c");
  mkdirSync(join(a, "claude"), { recursive: true });
  mkdirSync(b);
  mkdirSync(c);
  writeFileSync(join(b, "claude"), "#!/bin/sh\n", { mode: 0o644 });
  writeFileSync(join(c, "claude"), "#!/bin/sh\n", { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${a}:${b}:${c}`;
  try {
    // Salta el directorio y el no ejecutable, y encuentra el ejecutable válido que viene después.
    assert.equal(findBinary("claude"), join(c, "claude"));
  } finally {
    process.env.PATH = saved;
  }
});
