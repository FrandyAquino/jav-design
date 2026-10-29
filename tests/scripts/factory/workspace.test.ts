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
