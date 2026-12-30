import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { AuditFinding } from "../../../src/core/agents/designAudit.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { CHECK_EXIT, CHECK_RULES_VERSION, checkBytes, jsonDepthExceeds, MAX_CHECK_DEPTH, MAX_CHECK_NODES, MAX_CHECK_REPORT_BYTES, fitFindings, renderCheckHuman, runCheckFile } from "../../../src/server/cli/check.ts";
import { MAX_INPUT_BYTES, sha256 } from "../../../src/server/cli/files.ts";

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-clitest-check-"));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fixture(children: JavNode[]): JavDocument {
  const doc = starterDocument();
  doc.variables = {};
  doc.pages = [{ id: "page", name: "Página", background: "#ffffff", children }];
  return doc;
}
const clean = () => fixture([{ id: "t", type: "text", text: "Hola", color: "#000000", fontSize: 16, width: 120, height: 30 } as JavNode]);
// Texto blanco sobre blanco: error de contraste.
const flawed = () => fixture([{ id: "bad", type: "text", text: "Hola", color: "#ffffff", fontSize: 16, width: 120, height: 30 } as JavNode]);

async function put(name: string, data: string | Buffer) {
  const p = join(dir, name);
  await writeFile(p, data);
  return p;
}

test("jav check: documento válido sin errores → 0, informe versionado", async () => {
  const r = await runCheckFile(await put("ok.jav", JSON.stringify(clean())));
  assert.equal(r.exitCode, CHECK_EXIT.ok);
  assert.equal(r.valid, true);
  assert.equal(r.rulesVersion, CHECK_RULES_VERSION);
  assert.equal(r.summary?.errors, 0);
  assert.equal(r.file?.unchanged, true);
});

test("jav check: hallazgos de gravedad error → 10 y la lista los incluye", async () => {
  const r = await runCheckFile(await put("bad.jav", JSON.stringify(flawed())));
  assert.equal(r.exitCode, CHECK_EXIT.findings);
  assert.equal(r.valid, true);
  assert.ok(r.findings?.some((f) => f.severity === "error" && f.nodeIds.includes("bad")));
});

test("jav check: inválido, ilegible, demasiado grande o anidado → 3 con código estable", async () => {
  const cases: [string, string | Buffer, string][] = [
    ["json.jav", "{nope", "json"],
    ["enc.jav", Buffer.from([0xff, 0xfe, 0x00]), "encoding"],
    ["doc.jav", JSON.stringify({ format: "otro" }), "document"],
    ["deep.jav", `${"[".repeat(MAX_CHECK_DEPTH + 1)}${"]".repeat(MAX_CHECK_DEPTH + 1)}`, "too-deep"],
  ];
  for (const [name, data, code] of cases) {
    const r = await runCheckFile(await put(name, data));
    assert.equal(r.exitCode, CHECK_EXIT.invalid, name);
    assert.equal(r.problem?.code, code, name);
  }
  assert.equal((await runCheckFile(join(dir, "missing.jav"))).problem?.code, "unreadable");
  await mkdir(join(dir, "folder.jav"));
  assert.equal((await runCheckFile(join(dir, "folder.jav"))).problem?.code, "unreadable");
  const big = await put("big.jav", Buffer.alloc(MAX_INPUT_BYTES + 1, 32));
  const r = await runCheckFile(big);
  assert.equal(r.problem?.code, "too-large");
  assert.equal(r.file, null);
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = await put("locked.jav", JSON.stringify(clean()));
    await chmod(locked, 0o000);
    assert.equal((await runCheckFile(locked)).problem?.code, "unreadable");
    await chmod(locked, 0o600);
  }
});

test("jav check: un documento reparable no se repara (solo lectura estricta)", () => {
  const doc = clean() as unknown as Record<string, unknown>;
  doc.children = [];
  const bytes = Buffer.from(JSON.stringify(doc));
  assert.equal(checkBytes(bytes, sha256(bytes)).problem?.code, "document");
});

test("jav check: profundidad ignora llaves dentro de cadenas", () => {
  assert.equal(jsonDepthExceeds(JSON.stringify({ a: "[[[[[[\\\"{{{{" }), 2), false);
  assert.equal(jsonDepthExceeds("[[[", 2), true);
});

test("jav check: mismo archivo → mismo JSON; bytes intactos; capas de código inertes", async () => {
  const doc = clean();
  doc.pages[0]!.children.push({ id: "code-root", type: "frame", x: 400, width: 200, height: 200, fill: "#ffffff",
    code: { kind: "react", source: "throw new Error('no debe ejecutarse')" } } as JavNode);
  const text = JSON.stringify(doc);
  const p = await put("code.jav", text);
  const link = join(dir, "link.jav");
  await symlink(p, link);
  const a = await runCheckFile(p);
  const b = await runCheckFile(link);
  assert.equal(a.valid, true);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(await readFile(p, "utf8"), text);
});

test("jav check: el binario respeta JSON, códigos de salida y no cambia la CLI existente", async () => {
  const bin = resolve("bin/jav.mjs");
  const ok = await put("bin-ok.jav", JSON.stringify(clean()));
  const before = await readFile(ok);
  const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  const j = run("check", ok, "--json");
  assert.equal(j.status, 0);
  assert.equal(JSON.parse(j.stdout).valid, true);
  assert.equal(j.stdout.trim().split("\n").length, 1);
  assert.deepEqual(await readFile(ok), before);
  const human = run("check", await put("bin-bad.jav", JSON.stringify(flawed())));
  assert.equal(human.status, CHECK_EXIT.findings);
  assert.match(human.stdout, /válido con errores de auditoría/);
  assert.equal(run("check", "{x").status, CHECK_EXIT.invalid);
  assert.equal(run("check").status, CHECK_EXIT.usage);
  assert.match(run("check", "--help").stdout, /Códigos de salida/);
  assert.match(run("--help").stdout, /jav check/);
});

test("jav check: los errores de validación son diagnósticos cerrados, sin contenido del documento", async () => {
  const marker = "MARCADOR_PRIVADO_7f3a";
  const doc = clean() as unknown as Record<string, unknown>;
  doc.variables = { [`${marker} nombre`]: { type: "color", value: marker } };
  const bytes = Buffer.from(JSON.stringify(doc));
  const r = checkBytes(bytes, sha256(bytes));
  assert.equal(r.problem?.code, "document");
  assert.ok(!JSON.stringify(r).includes(marker));
  assert.ok(!renderCheckHuman(r).includes(marker));
});

test("jav check: el informe JSON tiene tamaño acotado y el recorte se declara", () => {
  const bytes = Buffer.from(JSON.stringify(flawed()));
  const report = checkBytes(bytes, sha256(bytes));
  const huge = "é".repeat(4000);
  const many: AuditFinding[] = Array.from({ length: 500 }, (_, i) => ({ id: `f${i}`, kind: "contrast", severity: "error",
    nodeIds: Array.from({ length: 100 }, (_, j) => `${huge}${j}`), message: huge, suggestion: huge, variable: huge, mode: huge, value: huge }));
  const r = fitFindings({ ...report, truncated: false }, many);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= MAX_CHECK_REPORT_BYTES);
  assert.equal(r.truncated, true);
  assert.ok(r.findings!.length > 0 && r.findings!.length < many.length);
  assert.ok(r.findings!.every((f) => f.nodeIds.length <= 20 && f.message.length <= 300));
  assert.equal(fitFindings({ ...report, truncated: false }, many.slice(0, 1)).truncated, true);
  const small: AuditFinding = { id: "s", kind: "contrast", severity: "error", nodeIds: ["a"], message: "m", suggestion: "s" };
  assert.equal(fitFindings({ ...report, truncated: false }, [small]).truncated, false);
});

test("jav check: un documento que excede el presupuesto de auditoría da un informe estable sin auditar", () => {
  const children = Array.from({ length: MAX_CHECK_NODES + 1 }, (_, i) => ({ id: `r${i}`, type: "rect", width: 1, height: 1 }) as JavNode);
  const bytes = Buffer.from(JSON.stringify(fixture(children)));
  const r = checkBytes(bytes, sha256(bytes));
  assert.equal(r.valid, true);
  assert.equal(r.exitCode, CHECK_EXIT.notAudited);
  assert.equal(r.problem?.code, "budget");
  assert.equal(r.findings, undefined);
});

test("jav check: si se omiten capas de un hallazgo se declara el recorte y los ids incluidos son exactos", async () => {
  const ids = Array.from({ length: 21 }, (_, i) => `label-${i}`);
  const doc = fixture(ids.map((id, i) => ({ id, type: "text", text: "Hola", color: "$missing", fontSize: 16, width: 120, height: 30, y: i * 40 }) as JavNode));
  const p = await put("missing-token.jav", JSON.stringify(doc));
  const r = await runCheckFile(p);
  const f = r.findings?.find((x) => x.kind === "missing-token");
  assert.ok(f);
  assert.ok(f.nodeIds.every((id) => ids.includes(id)));
  assert.equal(r.truncated, true);
  assert.equal(f.nodeIds.length + (f.omittedNodeIds ?? 0), 21);
  const bin = spawnSync(process.execPath, [resolve("bin/jav.mjs"), "check", p, "--json"], { encoding: "utf8" });
  assert.equal(JSON.parse(bin.stdout).truncated, true);
});

test("jav check: un nombre de documento acortado se declara", () => {
  const doc = clean();
  doc.name = "N".repeat(200);
  const bytes = Buffer.from(JSON.stringify(doc));
  const r = checkBytes(bytes, sha256(bytes));
  assert.equal(r.document?.name.length, 80);
  assert.equal(r.document?.nameTruncated, true);
  const short = Buffer.from(JSON.stringify(clean()));
  assert.equal(checkBytes(short, sha256(short)).document?.nameTruncated, undefined);
});

test("jav check: las omisiones de la auditoría (capas por hallazgo y hallazgos por regla) se suman y se declaran", async () => {
  const ids = Array.from({ length: 150 }, (_, i) => `t-${i}`);
  const doc = fixture(ids.map((id, i) => ({ id, type: "text", text: "Hola", color: "$missing", fontSize: 16, width: 120, height: 30, y: i * 40 }) as JavNode));
  const p = await put("missing-150.jav", JSON.stringify(doc));
  const r = await runCheckFile(p);
  const f = r.findings!.find((x) => x.kind === "missing-token")!;
  assert.equal(f.nodeIds.length, 20);
  assert.equal(f.omittedNodeIds, 130);
  const bin = spawnSync(process.execPath, [resolve("bin/jav.mjs"), "check", p, "--json"], { encoding: "utf8" });
  assert.equal(JSON.parse(bin.stdout).findings.find((x: { kind: string }) => x.kind === "missing-token").omittedNodeIds, 130);

  // 100 textos semitransparentes (contraste no evaluable): la regla muestra 60 y el informe debe declararlo.
  const texts = Array.from({ length: 100 }, (_, i) => ({ id: `u-${i}`, name: "N".repeat(100), type: "text", text: "Hola", color: "rgba(0,0,0,0.5)", fontSize: 16, width: 120, height: 30, y: i * 40 }) as JavNode);
  const q = await put("per-rule.jav", JSON.stringify(fixture(texts)));
  const r2 = await runCheckFile(q);
  assert.ok((r2.summary!.byKind["contrast-unknown"] ?? 0) > r2.findings!.filter((x) => x.kind === "contrast-unknown").length);
  assert.equal(r2.truncated, true);
});

test("jav check: el resumen legible marca con … los mensajes acortados", () => {
  const bytes = Buffer.from(JSON.stringify(flawed()));
  const r = checkBytes(bytes, sha256(bytes));
  r.findings = [{ id: "x", kind: "contrast", severity: "error", nodeIds: ["a"], message: "M".repeat(250), suggestion: "" }];
  assert.match(renderCheckHuman(r), /M{200}…/);
});

test("jav check: el resumen legible marca con … un nombre de documento acortado (auditado y sin auditar)", () => {
  const long = "N".repeat(200);
  const doc = clean();
  doc.name = long;
  const bytes = Buffer.from(JSON.stringify(doc));
  assert.match(renderCheckHuman(checkBytes(bytes, sha256(bytes))), new RegExp(`«N{80}…»`));
  const short = Buffer.from(JSON.stringify(clean()));
  assert.doesNotMatch(renderCheckHuman(checkBytes(short, sha256(short))).split("\n")[0]!, /…»/);
  const big = fixture(Array.from({ length: MAX_CHECK_NODES + 1 }, (_, i) => ({ id: `r${i}`, type: "rect", width: 1, height: 1 }) as JavNode));
  big.name = long;
  const bigBytes = Buffer.from(JSON.stringify(big));
  const r = checkBytes(bigBytes, sha256(bigBytes));
  assert.equal(r.problem?.code, "budget");
  assert.match(renderCheckHuman(r), new RegExp(`«N{80}…»`));
});

test("jav check: normalizar espacios de un mensaje no añade …", () => {
  const bytes = Buffer.from(JSON.stringify(flawed()));
  const r = checkBytes(bytes, sha256(bytes));
  r.findings = [{ id: "x", kind: "contrast", severity: "error", nodeIds: ["a"], message: `${"M".repeat(190)}${" ".repeat(30)}fin`, suggestion: "" }];
  assert.doesNotMatch(renderCheckHuman(r), /…\n/);
  assert.match(renderCheckHuman(r), /M{190} fin\n/);
});
