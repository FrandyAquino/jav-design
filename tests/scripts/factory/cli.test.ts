import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { append, loadJob } from "../../../scripts/factory/store.ts";

// Punta a punta del CLI sobre un repositorio temporal: nunca toca este repo ni su .factory.
const ROOT = resolve(import.meta.dirname, "../../..");
const SCRIPT = join(ROOT, "scripts", "factory.ts");
const TSX = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "esm", "index.mjs")).href;
const repos: string[] = [];
after(() => repos.forEach((r) => rmSync(r, { recursive: true, force: true })));

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "jav-factory-"));
  repos.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "master");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "Test");
  cpSync(join(ROOT, ".claude", "agents"), join(dir, ".claude", "agents"), { recursive: true });
  mkdirSync(join(dir, "src", "editor"), { recursive: true });
  writeFileSync(join(dir, "src", "editor", "x.tsx"), "export const x = 1;\n");
  writeFileSync(join(dir, ".gitignore"), ".factory/\n");
  writeFileSync(join(dir, "AGENTS.md"), "# guía\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  return dir;
}

function cli(dir: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ["--import", TSX, SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, JAV_FACTORY_ROOT: dir, CLAUDECODE: "1" } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const ok = (dir: string, ...args: string[]) => {
  const r = cli(dir, ...args);
  assert.equal(r.code, 0, r.out);
  return r.out.trim();
};
const candidateOf = (out: string) => /Candidato: (\S+)/.exec(out)![1]!;
const status = (dir: string) => execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });

test("audit-only: revisión de diseño → gate → COMPLETED sin tocar el árbol", () => {
  const dir = repo();
  const id = ok(dir, "new", "Auditar el canvas", "--workflow", "audit-only", "--lanes", "design");
  const lanes = ok(dir, "advance", id, "REVIEWING");
  assert.match(lanes, /design\s+jav-design-critic/);
  const report = join(dir, ".factory", "critic.md");
  writeFileSync(report, "[media] src/editor/x.tsx:1 — contraste bajo — usa text-fg\nVEREDICTO: CAMBIOS\n");
  assert.match(cli(dir, "review", id, "design", "--candidate", candidateOf(lanes), "--file", report).out, /run-start/);
  ok(dir, "run-start", id, "design", "jav-design-critic");
  assert.match(ok(dir, "review", id, "design", "--candidate", candidateOf(lanes), "--file", report), /CONSOLIDATING/);
  assert.match(ok(dir, "gate", id), /COMPLETED/);
  assert.equal(status(dir), "");
  assert.equal(loadJob(dir, id).reviews[0]!.findings[0]!.severity, "medium");
});

test("una revisión de otro candidato se rechaza y un audit que modifica archivos queda bloqueado", () => {
  const dir = repo();
  const id = ok(dir, "new", "Auditar", "--workflow", "audit-only");
  const cand = candidateOf(ok(dir, "advance", id, "REVIEWING"));
  writeFileSync(join(dir, "src", "editor", "x.tsx"), "export const x = 2;\n");
  const report = join(dir, ".factory", "r.md");
  writeFileSync(report, "VEREDICTO: APROBADO\n");
  const stale = cli(dir, "review", id, "design", "--candidate", cand, "--file", report);
  assert.equal(stale.code, 1);
  assert.match(stale.out, /cambió/);
  const now = candidateOf(ok(dir, "lanes", id));
  ok(dir, "run-start", id, "design", "jav-design-critic");
  writeFileSync(join(dir, ".factory", "cut.md"), "[alta] src/editor/x.tsx — informe cortado");
  assert.match(cli(dir, "review", id, "design", "--candidate", now, "--file", join(dir, ".factory", "cut.md")).out, /VEREDICTO/);
  ok(dir, "review", id, "design", "--candidate", now, "--file", report);
  const gate = cli(dir, "gate", id);
  assert.match(gate.out, /solo lectura/);
  assert.match(gate.out, /BLOCKED/);
  // Un BLOCKED no se deja con advance al estado previo ni con resume desde un agente.
  assert.match(cli(dir, "advance", id, "CONSOLIDATING").out, /resume/);
  assert.match(cli(dir, "advance", id, "resume").out, /persona/);
  assert.equal(loadJob(dir, id).state, "BLOCKED");
  assert.match(cli(dir, "review", id, "design", "--candidate", now, "--file", "/etc/hosts").out, /REVIEWING|dentro del repositorio/);
});

test("trabajo de escritura: árbol sucio, un trabajo a la vez, sin saltos de gate ni aprobaciones de agentes", () => {
  const dir = repo();
  writeFileSync(join(dir, "ajeno.txt"), "cambio del usuario\n");
  const dirty = cli(dir, "new", "Botón de exportar");
  assert.equal(dirty.code, 1);
  assert.match(dirty.out, /sin confirmar/);
  rmSync(join(dir, "ajeno.txt"));

  const id = ok(dir, "new", "Botón de exportar");
  assert.equal(cli(dir, "new", "Otro").code, 1);
  assert.match(cli(dir, "advance", id, "CONSOLIDATING").out, /rechazado|no está permitido/);
  ok(dir, "advance", id, "IMPLEMENTING");
  assert.match(cli(dir, "advance", id, "VERIFYING").out, /no hay cambios/);
  writeFileSync(join(dir, "src", "editor", "x.tsx"), "export const x = 3;\n");
  ok(dir, "advance", id, "VERIFYING");
  assert.match(cli(dir, "advance", id, "REVIEWING").out, /faltan recibos/);
  assert.match(cli(dir, "check", id, "rm").out, /fuera del catálogo/);
  assert.match(cli(dir, "approve", id, "delivery").out, /persona/);
  assert.match(ok(dir, "cancel", id), /CANCELLED/);
  assert.equal(loadJob(dir, id).state, "CANCELLED");
});

test("tras un cierre, un proceso perdido deja el trabajo INTERRUPTED y se reanuda sin repetir nada", () => {
  const dir = repo();
  const id = ok(dir, "new", "Arreglo", "--workflow", "bugfix");
  ok(dir, "advance", id, "IMPLEMENTING");
  writeFileSync(join(dir, "src", "editor", "x.tsx"), "export const x = 4;\n");
  ok(dir, "advance", id, "VERIFYING");
  append(dir, id, "fábrica", { type: "run.started", data: { runId: "dead", role: "qa", agent: "factory-checks", provider: "local", model: "-", pid: 2 ** 22 + 7, leaseUntil: new Date(Date.now() + 60_000).toISOString() } });
  assert.match(ok(dir, "recover"), /INTERRUPTED/);
  assert.equal(loadJob(dir, id).state, "INTERRUPTED");
  assert.match(ok(dir, "recover"), /Nada que recuperar/);
  assert.match(ok(dir, "advance", id, "resume"), /VERIFYING/);
  assert.equal(loadJob(dir, id).runs[0]!.finished?.status, "interrupted");
});

test("roles y agentes salen del registro existente de .claude/agents", () => {
  const dir = repo();
  const id = ok(dir, "new", "Tarea", "--workflow", "ui-change");
  assert.match(ok(dir, "run-start", id, "builder", "jav-ui-engineer"), /^[a-f0-9]{12}$/);
  assert.match(cli(dir, "run-start", id, "builder", "jav-code-reviewer").out, /lo cubren/);
  assert.match(cli(dir, "run-start", id, "builder", "agente-inventado").out, /lo cubren/);
});

test("verify detecta un log de recibo alterado y gate bloquea un registro roto", () => {
  const dir = repo();
  const id = ok(dir, "new", "Auditar", "--workflow", "audit-only");
  const cand = candidateOf(ok(dir, "advance", id, "REVIEWING"));
  assert.match(ok(dir, "verify", id), /íntegro/);
  // Un recibo cuyo log no casa con su hash (o un log borrado) es un registro roto.
  append(dir, id, "fábrica", { type: "check.recorded", data: { name: "test", status: "passed", exitCode: 0, candidate: cand, durationMs: 1, log: ".factory/no-existe.log", logSha256: "x" } });
  const v = cli(dir, "verify", id);
  assert.equal(v.code, 1);
  assert.match(v.out, /falta el log/);
  ok(dir, "run-start", id, "design", "jav-design-critic");
  writeFileSync(join(dir, ".factory", "r.md"), "VEREDICTO: APROBADO\n");
  ok(dir, "review", id, "design", "--candidate", cand, "--file", join(dir, ".factory", "r.md"));
  assert.match(cli(dir, "gate", id).out, /integridad[\s\S]*BLOCKED/);
});

/** Lleva un trabajo de escritura hasta PREPARING_PR con recibos y revisiones reales en el registro. */
function toConsolidating(dir: string, content: string): string {
  const id = ok(dir, "new", "Cambio pequeño");
  ok(dir, "advance", id, "IMPLEMENTING");
  writeFileSync(join(dir, "src", "editor", "x.tsx"), content);
  ok(dir, "advance", id, "VERIFYING");
  const cand = candidateOf(ok(dir, "lanes", id));
  // Recibos con log real y hash coherente (verify los comprueba); el catálogo necesita npm, que aquí no hay.
  mkdirSync(join(dir, ".factory", "logs"), { recursive: true });
  for (const name of ["typecheck", "test", "build", "ui-shots"]) {
    const log = `.factory/logs/${name}.log`;
    writeFileSync(join(dir, log), "$ npm x\n\nok");
    const logSha256 = createHash("sha256").update("ok").digest("hex");
    append(dir, id, "fábrica", { type: "check.recorded", data: { name, status: "passed", exitCode: 0, candidate: cand, durationMs: 1, log, logSha256 } });
  }
  ok(dir, "advance", id, "REVIEWING");
  const report = join(dir, ".factory", "ok.md");
  writeFileSync(report, "[baja] src/editor/x.tsx:1 — pulido\nVEREDICTO: APROBADO\n");
  for (const [lane, agent] of [["code-review", "jav-code-reviewer"], ["design", "jav-design-critic"]] as const) {
    ok(dir, "run-start", id, lane, agent);
    ok(dir, "review", id, lane, "--candidate", cand, "--file", report);
  }
  return id;
}

function toPreparing(dir: string, content: string): string {
  const id = toConsolidating(dir, content);
  assert.match(ok(dir, "gate", id), /PREPARING_PR/);
  return id;
}

test("deliver escribe parche y borrador versionados y deja el trabajo en PR_READY", () => {
  const dir = repo();
  const id = toPreparing(dir, "export const x = 5;\n");
  const out = ok(dir, "deliver", id);
  assert.match(out, /PR_READY/);
  const job = loadJob(dir, id);
  const patchArt = job.artifacts.find((a) => a.kind === "patch")!;
  assert.match(patchArt.path, /-v1\.patch$/);
  assert.ok(readFileSync(join(dir, patchArt.path), "utf8").includes("export const x = 5;"));
  assert.match(ok(dir, "verify", id), /íntegro/);
  assert.equal(status(dir).trim(), "M src/editor/x.tsx");
});

test("deliver se niega si el parche trae algo con forma de credencial y dice dónde, sin repetirlo", () => {
  const dir = repo();
  const secret = `${"ghp"}_${"a".repeat(30)}`;
  const id = toPreparing(dir, `export const token = "${secret}";\n`);
  const r = cli(dir, "deliver", id);
  assert.equal(r.code, 1);
  assert.match(r.out, /credencial/);
  assert.match(r.out, /src\/editor\/x\.tsx/);
  assert.ok(!r.out.includes(secret.slice(0, 8)));
  assert.equal(loadJob(dir, id).state, "PREPARING_PR");
});

test("la spec solo se registra antes de aprobarse y su edición posterior bloquea el gate", () => {
  const dir = repo();
  mkdirSync(join(dir, "docs", "specs"), { recursive: true });
  writeFileSync(join(dir, "docs", "specs", "001-x.md"), "# spec v1\n");
  const id = ok(dir, "new", "Con spec", "--allow-dirty");
  assert.match(cli(dir, "artifact", id, "spec", "docs/specs/001-x.md").out, /SPECIFYING/);
  ok(dir, "advance", id, "SPECIFYING");
  assert.match(ok(dir, "artifact", id, "spec", "docs/specs/001-x.md"), /v1/);
  assert.match(ok(dir, "artifact", id, "spec", "docs/specs/001-x.md"), /sin cambios/);
  assert.match(cli(dir, "artifact", id, "spec", "docs/specs/\u001b[2J.md").out, /control/);
  ok(dir, "advance", id, "PLANNING");
  assert.match(cli(dir, "artifact", id, "spec", "docs/specs/001-x.md").out, /solo se registra/);
  assert.equal(loadJob(dir, id).artifacts.length, 1);
});

test("gate bloquea si la spec registrada se editó en disco", () => {
  const dir = repo();
  mkdirSync(join(dir, "docs", "specs"), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), ".factory/\ndocs/\n");
  execFileSync("git", ["commit", "-qam", "ignora docs"], { cwd: dir });
  writeFileSync(join(dir, "docs", "specs", "001-x.md"), "# spec\n");
  const id = toConsolidating(dir, "export const x = 6;\n");
  const sha256 = createHash("sha256").update("# spec\n").digest("hex");
  append(dir, id, "director", { type: "artifact.added", data: { kind: "spec", path: "docs/specs/001-x.md", sha256, version: 1 } });
  writeFileSync(join(dir, "docs", "specs", "001-x.md"), "# spec reescrita\n");
  const r = cli(dir, "gate", id);
  assert.match(r.out, /la spec docs\/specs\/001-x\.md cambió/);
  assert.match(r.out, /FIXING/);
});
