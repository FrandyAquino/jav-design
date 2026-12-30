import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installOptions, installPlan, recoverInstall, runInstall, receiptProblem, runningInstalled, sameDir } from "../../scripts/desktopInstall.ts";

test("desktop:install exige nombrar el canal, también producción", () => {
  assert.throws(() => installOptions([]), /--channel/);
  assert.throws(() => installOptions(["--dest", "/tmp/x"]), /--channel/);
  assert.deepEqual(installOptions(["--channel", "nightly"]), { channel: "nightly", dest: "/Applications", help: false });
  assert.deepEqual(installOptions(["--channel", "production", "--dest", "/tmp/apps/"]), { channel: "production", dest: "/tmp/apps", help: false });
  assert.throws(() => installOptions(["--channel", "nightly", "--dest", "relativa"]));
  assert.throws(() => installOptions(["--channel", "nightly", "--force"]));
});

test("el plan solo nombra la app de su canal", () => {
  const n = installPlan("nightly", "/Applications", "1");
  assert.equal(n.target, "/Applications/Jav Design Nightly.app");
  assert.equal(n.staging, "/Applications/.Jav Design Nightly.app.installing-1");
  assert.equal(n.previous, "/Applications/.Jav Design Nightly.app.previous-1");
  assert.equal(installPlan("production", "/Applications", "1").target, "/Applications/Jav Design.app");
});

test("la app del otro canal abierta no bloquea; la del mismo sí", () => {
  const rows = [
    { pid: 1, parent: 0, started: "", command: "/Applications/Jav Design.app/Contents/MacOS/Jav Design" },
    { pid: 2, parent: 0, started: "", command: "/Applications/Jav Design Nightly.app/Contents/MacOS/Jav Design Nightly" },
  ];
  assert.deepEqual(runningInstalled(rows, "/Applications/Jav Design Nightly.app").map((r) => r.pid), [2]);
  assert.deepEqual(runningInstalled(rows, "/Applications/Jav Design.app").map((r) => r.pid), [1]);
});

test("el recibo debe ser del canal, del artefacto y con firma nativa", () => {
  const expected = { channel: "nightly" as const, artifact: "/r/a.app", buildId: "b", artifactHash: "h" };
  const ok = { channel: "nightly", artifact: "/r/a.app", buildId: "b", artifactHash: "h", signingVerified: true, cross: false, os: "mac" };
  assert.equal(receiptProblem(ok, expected), null);
  assert.match(receiptProblem({ ...ok, channel: undefined }, expected)!, /production/);
  assert.ok(receiptProblem({ ...ok, artifactHash: "x" }, expected));
  assert.ok(receiptProblem({ ...ok, signingVerified: false }, expected));
  assert.ok(receiptProblem({ ...ok, cross: true }, expected));
  assert.ok(receiptProblem({ ...ok, buildId: "c" }, expected));
});

const child = new URL("./fixtures/installChild.ts", import.meta.url).pathname;
const APP = "Jav Design Nightly.app";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "jav-install-test-"));
  const artifact = join(root, "build", APP);
  mkdirSync(join(artifact, "Contents"), { recursive: true });
  writeFileSync(join(artifact, "Contents", "version"), "nueva");
  const dest = join(root, "Applications");
  mkdirSync(join(dest, APP, "Contents"), { recursive: true });
  writeFileSync(join(dest, APP, "Contents", "version"), "anterior");
  return { root, artifact, dest };
}
const version = (dest: string) => readFileSync(join(dest, APP, "Contents", "version"), "utf8");
const run = (artifact: string, dest: string, killAt = "") =>
  spawnSync(process.execPath, ["--import", "tsx", child, artifact, dest, killAt], { encoding: "utf8" });

test("interrumpir en cada paso nunca deja el destino sin app y el siguiente intento lo recupera", () => {
  for (const step of ["locked", "staged", "verified", "moved-previous", "placed", "done"]) {
    const { root, artifact, dest } = fixture();
    try {
      const killed = run(artifact, dest, step);
      assert.equal(killed.signal, "SIGKILL", step);
      const after = readdirSync(dest);
      // Entre los dos renombres la app puede faltar, pero la anterior queda apartada para recuperarla.
      assert.ok(after.includes(APP) || after.some((n) => n.startsWith(`.${APP}.previous-`)), `${step}: ${after}`);
      const ok = run(artifact, dest);
      assert.equal(ok.status, 0, `${step}: ${ok.stderr}`);
      assert.equal(version(dest), "nueva", step);
      assert.deepEqual(readdirSync(dest), [APP], `${step}: sin restos ni candado`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("solo recuperar (sin instalar) devuelve la anterior tras morir entre los dos renombres", () => {
  const { root, artifact, dest } = fixture();
  try {
    assert.equal(run(artifact, dest, "moved-previous").signal, "SIGKILL");
    assert.ok(!readdirSync(dest).includes(APP));
    const { done } = recoverInstall("nightly", dest);
    assert.ok(done.some((a) => a.startsWith("restaurada")), done.join());
    assert.equal(version(dest), "anterior");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("dos instalaciones a la vez: la segunda se niega mientras la primera tiene el candado", async () => {
  const { root, artifact, dest } = fixture();
  try {
    const first = spawn(process.execPath, ["--import", "tsx", child, artifact, dest, "", "3000"], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise<void>((resolve) => first.stdout.on("data", (d) => { if (String(d).includes("locked")) resolve(); }));
    const second = run(artifact, dest);
    assert.equal(second.status, 1);
    assert.match(second.stderr, /Otra instalación \(PID \d+\) está en curso\. Si no hay ninguna instalación en curso, revisa y borra a mano .*install-lock/);
    const code = await new Promise<number | null>((resolve) => first.once("exit", resolve));
    assert.equal(code, 0);
    assert.equal(version(dest), "nueva");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("una carpeta nueva con el inodo reutilizado no se confunde con la copia de este intento", () => {
  const copia = { dev: 1n, ino: 42n, birthtimeNs: 1_000n };
  assert.equal(sameDir(copia, { ...copia }), true);
  assert.equal(sameDir(copia, { ...copia, birthtimeNs: 2_000n }), false);
  assert.equal(sameDir(copia, null), false);
});

test("el rollback solo retira la copia de este intento y nunca sigue enlaces", () => {
  const { root, artifact, dest } = fixture();
  try {
    const deps = { copy: (from: string, to: string) => spawnSync("cp", ["-R", from, to]), verify: () => {}, running: () => false };
    // La verificación final falla: vuelve la anterior.
    let calls = 0;
    assert.throws(() => runInstall("nightly", artifact, dest, "h", { ...deps, hash: () => (++calls === 1 ? "h" : "otro") }), /no coincide/);
    assert.equal(version(dest), "anterior");
    assert.deepEqual(readdirSync(dest), [APP]);
    // Si otro proceso sustituye la app tras colocarla, el rollback no la borra.
    assert.throws(() => runInstall("nightly", artifact, dest, "h", { ...deps, hash: () => "h", step: (s) => {
      if (s === "placed") { rmSync(join(dest, APP), { recursive: true }); mkdirSync(join(dest, APP, "Contents"), { recursive: true }); writeFileSync(join(dest, APP, "Contents", "version"), "ajena"); throw new Error("fallo simulado"); }
    } }), /fallo simulado/);
    assert.equal(version(dest), "ajena");
    // Un destino que es un enlace no se toca.
    rmSync(join(dest, APP), { recursive: true });
    symlinkSync(join(root, "build"), join(dest, APP));
    assert.throws(() => runInstall("nightly", artifact, dest, "h", { ...deps, hash: () => "h" }), /no es una carpeta normal/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const fakeDeps = { copy: (from: string, to: string) => { spawnSync("cp", ["-R", from, to]); }, verify: () => {}, hash: () => "h", running: () => false };
const LOCK = `.${APP}.install-lock`;

test("candado sin dueño legible (vacío o a medio escribir) o de otro usuario: ocupado, sin tocarlo", () => {
  const { root, artifact, dest } = fixture();
  try {
    for (const content of ["", "{\"attempt\":", JSON.stringify({ attempt: "x", pid: 1, uid: (process.getuid?.() ?? 0) + 1 })]) {
      writeFileSync(join(dest, LOCK), content);
      assert.throws(() => runInstall("nightly", artifact, dest, "h", fakeDeps), (e: Error) => e.message.includes(join(realpathSync(dest), LOCK)), JSON.stringify(content));
      assert.equal(readFileSync(join(dest, LOCK), "utf8"), content, "el candado no se toca");
      assert.equal(version(dest), "anterior");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("PID reutilizado: un candado cuyo PID está vivo nunca se reclama; con el PID muerto, sí", () => {
  const { root, artifact, dest } = fixture();
  try {
    const uid = process.getuid?.() ?? -1;
    // El PID del candado ahora es de otro proceso vivo (este mismo): ocupado.
    writeFileSync(join(dest, LOCK), JSON.stringify({ attempt: "viejo", pid: process.pid, uid }));
    assert.throws(() => runInstall("nightly", artifact, dest, "h", fakeDeps), /Otra instalación \(PID \d+\)/);
    // Un PID que ya terminó: se reclama y se instala.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    writeFileSync(join(dest, LOCK), JSON.stringify({ attempt: "viejo", pid: Number(dead.stdout), uid }));
    runInstall("nightly", artifact, dest, "h", fakeDeps);
    assert.equal(version(dest), "nueva");
    assert.deepEqual(readdirSync(dest), [APP]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("sustitución entre la comprobación y el borrado: lo ajeno vuelve a su sitio y nada se pierde", () => {
  const { root, artifact, dest } = fixture();
  try {
    // Tras colocar la copia, otro proceso la cambia por la suya y la instalación falla: el rollback aparta lo que hay,
    // ve que no es su copia y lo devuelve.
    assert.throws(() => runInstall("nightly", artifact, dest, "h", { ...fakeDeps, step: (s) => {
      if (s === "placed") {
        // La ajena existe antes de quitar la copia: si no, en Linux puede reutilizar su inodo y pasar por la registrada.
        const foreign = join(root, "ajena.app");
        mkdirSync(join(foreign, "Contents"), { recursive: true });
        writeFileSync(join(foreign, "Contents", "version"), "ajena");
        rmSync(join(dest, APP), { recursive: true });
        renameSync(foreign, join(dest, APP));
        throw new Error("fallo simulado");
      }
    } }), /no es de esta instalación; se dejó en su sitio/);
    assert.equal(version(dest), "ajena");
    assert.ok(!readdirSync(dest).some((n) => n.includes(".trash-")), "sin restos apartados");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("recuperación con algo que no coincide con el registro: se detiene, lo nombra y no toca nada", () => {
  const { root, artifact, dest } = fixture();
  try {
    assert.equal(run(artifact, dest, "moved-previous").signal, "SIGKILL");
    const previous = readdirSync(dest).find((n) => n.includes(".previous-"))!;
    // Alguien sustituye la versión apartada por otra carpeta: la huella ya no coincide.
    rmSync(join(dest, previous), { recursive: true });
    mkdirSync(join(dest, previous));
    const before = readdirSync(dest).sort();
    assert.throws(() => recoverInstall("nightly", dest), /ambiguo; no se tocó nada\. Revisa: .*previous-/);
    assert.deepEqual(readdirSync(dest).sort(), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("registro de transacción ajeno o malformado: no se toca nada, se nombra el archivo y se explica qué revisar", () => {
  const { root, dest } = fixture();
  try {
    const record = join(realpathSync(dest), `.${APP}.install-txn.json`);
    const ok = { target: { dev: "1", ino: "2", birthtimeNs: "3" }, staging: { dev: "1", ino: "4", birthtimeNs: "5" } };
    const good = { v: 1, attempt: "1798593787359-123-0a1b2c3d", phase: "ready", ids: ok };
    // Una carpeta ajena que un registro con rutas podría intentar borrar.
    mkdirSync(join(root, "ajena"));
    const cases: [string, string | object, number?][] = [
      ["rutas a otras carpetas", { ...good, staging: join(root, "ajena"), previous: join(root, "ajena") }],
      ["`..` en el id", { ...good, attempt: "../../ajena" }],
      ["alias del destino en el id", { ...good, attempt: `1798593787359-123-0a1b2c3d/../../${APP}` }],
      ["huella malformada", { ...good, ids: { target: { dev: "1", ino: "x", birthtimeNs: "3" }, staging: ok.staging } }],
      ["huella con campos de más", { ...good, ids: { target: { ...ok.target, path: "/" }, staging: ok.staging } }],
      ["fase ready sin copia", { ...good, ids: { target: ok.target, staging: null } }],
      ["campos de más", { ...good, extra: 1 }],
      ["JSON roto", "{"],
      ["demasiado grande", JSON.stringify({ ...good, pad: "x".repeat(4096) })],
      ["escribible por otros", good, 0o666],
    ];
    const before = () => readdirSync(dest).sort().join() + readdirSync(root).sort().join();
    for (const [name, content, mode] of cases) {
      writeFileSync(record, typeof content === "string" ? content : JSON.stringify(content), { mode: 0o600 });
      if (mode) chmodSync(record, mode);
      const snapshot = before();
      assert.throws(() => recoverInstall("nightly", dest), (e: Error) => e.message.includes(record) && /no se tocó nada\. Comprueba/.test(e.message), name);
      assert.equal(before(), snapshot, `${name}: nada cambió`);
      assert.ok(existsSync(join(root, "ajena")), name);
      assert.equal(version(dest), "anterior", name);
      rmSync(record);
    }
    // Registro que es un enlace simbólico (aunque apunte a un registro válido): no se sigue.
    writeFileSync(join(root, "valido.json"), JSON.stringify(good), { mode: 0o600 });
    symlinkSync(join(root, "valido.json"), record);
    assert.throws(() => recoverInstall("nightly", dest), /enlace simbólico; no se tocó nada/);
    rmSync(record);
    // Un registro bien formado de un intento propio: las rutas se derivan del id y del destino canónico.
    writeFileSync(record, JSON.stringify({ ...good, phase: "staging", ids: { target: null, staging: null } }), { mode: 0o600 });
    assert.deepEqual(recoverInstall("nightly", dest), { done: [], ambiguous: [] });
    assert.ok(!existsSync(record));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("aviso al instalar Nightly junto a una producción anterior a los canales", async () => {
  const { productionNotice } = await import("../../scripts/desktopInstall.ts");
  const root = mkdtempSync(join(tmpdir(), "jav-aviso-"));
  try {
    assert.equal(productionNotice("nightly", root), null, "sin producción instalada");
    const resources = join(root, "Jav Design.app", "Contents", "Resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(resources, "build-identity.json"), JSON.stringify({ schema: 1, buildId: "x" }));
    assert.match(productionNotice("nightly", root)!, /anterior a los canales/);
    assert.equal(productionNotice("production", root), null);
    writeFileSync(join(resources, "build-identity.json"), JSON.stringify({ schema: 1, channel: "production" }));
    assert.equal(productionNotice("nightly", root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
