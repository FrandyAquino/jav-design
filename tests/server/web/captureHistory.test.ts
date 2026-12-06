import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, utimesSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { CAPTURE_SEARCH_LIMITS } from "../../../src/core/web/captureSearch.ts";
import { CAPTURE_HISTORY_FILE, CAPTURE_HISTORY_LOCK, CAPTURE_HISTORY_NOT_OWNER, CaptureHistoryError, createCaptureHistory, type CaptureHistoryOptions } from "../../../src/server/web/captureHistory.ts";

const root = mkdtempSync(join(tmpdir(), "jav-capture-history-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, `p${n++}`);
const quiet = () => {};

function make(dir: string, extra: Partial<CaptureHistoryOptions> = {}) {
  let remember = true;
  let clock = 1_000;
  const logs: string[] = [];
  const history = createCaptureHistory({
    dir,
    remember: () => remember,
    log: (m) => logs.push(m),
    now: () => (clock += 10),
    writeDelayMs: 0,
    ...extra,
  });
  return { history, logs, setRemember: (v: boolean) => (remember = v) };
}

const fileOf = (dir: string) => JSON.parse(readFileSync(join(dir, CAPTURE_HISTORY_FILE), "utf8")) as { v: number; entries: { kind: string; text: string }[] };

test("guarda búsquedas y páginas (origen + ruta) en 0600 dentro de una carpeta 0700, escritura atómica", async () => {
  const dir = fresh();
  const { history } = make(dir);
  const h = await history;
  h.addVisit("https://ejemplo.com/a?token=secreto#frag");
  h.addSearch("  recetas\nde pan ");
  await h.flush();
  const file = fileOf(dir);
  assert.equal(file.v, 1);
  assert.deepEqual(file.entries.map((e) => [e.kind, e.text]), [["search", "recetas de pan"], ["visit", "https://ejemplo.com/a"]]);
  assert.equal(statSync(join(dir, CAPTURE_HISTORY_FILE)).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  // El archivo y el candado de propiedad (sin temporales).
  assert.deepEqual(readdirSync(dir).sort(), [CAPTURE_HISTORY_FILE, CAPTURE_HISTORY_LOCK].sort());
  // Nada de la query ni del fragmento llega al disco.
  assert.doesNotMatch(readFileSync(join(dir, CAPTURE_HISTORY_FILE), "utf8"), /secreto|frag/);
  // Al volver a abrir se lee lo guardado.
  const again = await createCaptureHistory({ dir, remember: () => true, log: quiet });
  assert.deepEqual(again.list().map((e) => e.text), ["recetas de pan", "https://ejemplo.com/a"]);
});

test("ignora lo que no es una página http(s) ni las páginas de resultados de los buscadores", async () => {
  const dir = fresh();
  const h = await make(dir).history;
  for (const raw of ["about:blank", "jav-local://tok/index.html", "javascript:alert(1)", "https://u:p@e.com/", "https://duckduckgo.com/?q=hola", 42, null]) h.addVisit(raw);
  h.addSearch("");
  h.addSearch("\n\t");
  assert.deepEqual(h.list(), []);
  await h.flush();
  assert.equal(existsSync(join(dir, CAPTURE_HISTORY_FILE)), false);
});

test("«Recordar sesiones» apagado: nada nuevo llega al disco, tampoco al volver a encenderlo", async () => {
  const dir = fresh();
  const m = make(dir);
  const h = await m.history;
  h.addVisit("https://guardada.com/");
  await h.flush();
  m.setRemember(false);
  h.addVisit("https://privada.com/");
  h.addSearch("búsqueda privada");
  // La guardada se vuelve a visitar con la opción apagada: ni su hora cambia en disco.
  h.addVisit("https://guardada.com/");
  await h.flush();
  assert.deepEqual(h.list().map((e) => e.text), ["https://guardada.com/", "búsqueda privada", "https://privada.com/"]);
  const before = readFileSync(join(dir, CAPTURE_HISTORY_FILE), "utf8");
  assert.doesNotMatch(before, /privada/);
  m.setRemember(true);
  h.addSearch("pública");
  await h.flush();
  const after = readFileSync(join(dir, CAPTURE_HISTORY_FILE), "utf8");
  assert.doesNotMatch(after, /privada/);
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["pública", "https://guardada.com/"]);
});

test("sin archivo previo y con «Recordar sesiones» apagado no se crea nada", async () => {
  const dir = fresh();
  const m = make(dir);
  m.setRemember(false);
  const h = await m.history;
  h.addSearch("hola");
  h.addVisit("https://e.com/");
  await h.flush();
  assert.equal(existsSync(dir), false);
  assert.equal(h.list().length, 2);
});

test("tope de entradas, sin repetidos (la repetida sube arriba) y sin repetir la misma visita seguida", async () => {
  const dir = fresh();
  const h = await make(dir).history;
  for (let i = 0; i < CAPTURE_SEARCH_LIMITS.historyEntries + 30; i++) h.addSearch(`q${i}`);
  assert.equal(h.list().length, CAPTURE_SEARCH_LIMITS.historyEntries);
  h.addSearch("q100");
  assert.equal(h.list()[0]!.text, "q100");
  assert.equal(h.list().filter((e) => e.text === "q100").length, 1);
  h.addVisit("https://e.com/a?x=1");
  h.addVisit("https://e.com/a?x=2");
  assert.equal(h.list().filter((e) => e.text === "https://e.com/a").length, 1);
  await h.flush();
  assert.equal(fileOf(dir).entries.length, CAPTURE_SEARCH_LIMITS.historyEntries);
});

test("quitar una entrada y borrar todo (memoria y disco)", async () => {
  const dir = fresh();
  const h = await make(dir).history;
  h.addSearch("uno");
  h.addSearch("dos");
  await h.flush();
  const id = h.list().find((e) => e.text === "uno")!.id;
  const left = await h.remove(id);
  assert.deepEqual(left.map((e) => e.text), ["dos"]);
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["dos"]);
  // Id desconocido: no cambia nada.
  assert.deepEqual((await h.remove("ffffffffffffffff")).map((e) => e.text), ["dos"]);
  await h.clear();
  assert.deepEqual(h.list(), []);
  assert.equal(existsSync(join(dir, CAPTURE_HISTORY_FILE)), false);
  // Borrar sin archivo no falla.
  await h.clear();
});

test("archivo hostil: enlace, gigante, JSON roto, otra versión o entradas con forma rara → se ignora sin lanzar ni registrar rutas", async () => {
  const good = { id: "0123456789abcdef", kind: "visit", text: "https://e.com/", at: 5 };
  const cases: [string, (p: string) => void, number][] = [
    ["enlace", (p) => {
      const target = join(root, `destino-${n}.json`);
      writeFileSync(target, JSON.stringify({ v: 1, entries: [good] }));
      symlinkSync(target, p);
    }, 0],
    ["gigante", (p) => writeFileSync(p, JSON.stringify({ v: 1, entries: [good], pad: "x".repeat(CAPTURE_SEARCH_LIMITS.historyBytes) })), 0],
    ["roto", (p) => writeFileSync(p, "{v: 1"), 0],
    ["versión", (p) => writeFileSync(p, JSON.stringify({ v: 2, entries: [good] })), 0],
    ["carpeta", (p) => mkdirSync(p), 0],
    ["mezcla", (p) => writeFileSync(p, JSON.stringify({ v: 1, entries: [good, { ...good, id: "x" }, { ...good, id: "1111111111111111", text: "https://e.com/?t=1" }, "texto", { __proto__: { kind: "visit" } }] })), 1],
  ];
  for (const [name, seed, count] of cases) {
    const dir = fresh();
    mkdirSync(dir, { mode: 0o700 });
    seed(join(dir, CAPTURE_HISTORY_FILE));
    const logs: string[] = [];
    const h = await createCaptureHistory({ dir, remember: () => true, log: (m) => logs.push(m) });
    assert.equal(h.list().length, count, name);
    for (const m of logs) assert.doesNotMatch(m, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), name);
  }
});

test("carpeta privada como enlace: quitar falla con texto fijo y no escribe fuera", async () => {
  const outside = mkdtempSync(join(root, "fuera-"));
  const dir = fresh();
  symlinkSync(outside, dir);
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("hola");
  const id = h.list()[0]!.id;
  await assert.rejects(h.remove(id), (e: unknown) => e instanceof CaptureHistoryError && !e.message.includes(dir));
  await h.flush();
  assert.deepEqual(readdirSync(outside), []);
});

// ── Revisión cruzada (Codex) ──────────────────────────────────────────────────────────────────────────────

test("carpeta privada como enlace: ni se lee el archivo del destino ni `clear` lo borra", async () => {
  const outside = mkdtempSync(join(root, "fuera-"));
  writeFileSync(join(outside, CAPTURE_HISTORY_FILE), JSON.stringify({ v: 1, entries: [{ id: "0123456789abcdef", kind: "search", text: "ajeno", at: 1 }] }));
  const dir = fresh();
  symlinkSync(outside, dir);
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet });
  assert.deepEqual(h.list(), []);
  await assert.rejects(h.clear(), (e: unknown) => e instanceof CaptureHistoryError);
  assert.ok(existsSync(join(outside, CAPTURE_HISTORY_FILE)), "el archivo del destino sigue ahí");
});

test("borrar que falla queda pendiente: el reintento vuelve a fallar en vez de dar un «ok» sin escribir", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("secreta");
  await h.flush();
  const id = h.list()[0]!.id;
  // La carpeta pasa a no ser escribible (y su archivo tampoco se puede sustituir).
  chmodSync(dir, 0o500);
  try {
    await assert.rejects(h.remove(id));
    await assert.rejects(h.remove(id), "el segundo intento no puede decir que borró");
  } finally {
    chmodSync(dir, 0o700);
  }
  await h.remove(id);
  assert.doesNotMatch(existsSync(join(dir, CAPTURE_HISTORY_FILE)) ? readFileSync(join(dir, CAPTURE_HISTORY_FILE), "utf8") : "", /secreta/);
});

test("lo efímero nunca desaloja lo guardado ni crea archivo al quitarlo", async () => {
  const dir = fresh();
  const m = make(dir);
  const h = await m.history;
  for (let i = 0; i < CAPTURE_SEARCH_LIMITS.historyEntries; i++) h.addSearch(`g${i}`);
  await h.flush();
  m.setRemember(false);
  h.addSearch("privada");
  await h.flush();
  assert.equal(fileOf(dir).entries.length, CAPTURE_SEARCH_LIMITS.historyEntries);
  assert.ok(fileOf(dir).entries.some((e) => e.text === "g0"));
  const fresh2 = fresh();
  const m2 = make(fresh2);
  m2.setRemember(false);
  const h2 = await m2.history;
  h2.addSearch("solo memoria");
  await h2.remove(h2.list()[0]!.id);
  assert.equal(existsSync(fresh2), false);
});

test("tope de bytes al escribir: el archivo siempre lo puede volver a leer", async () => {
  const dir = fresh();
  const h = await make(dir).history;
  // Texto que el JSON escapa (comillas y barras): más bytes en disco que caracteres.
  for (let i = 0; i < CAPTURE_SEARCH_LIMITS.historyEntries; i++) h.addSearch(`${i} ${'\\"'.repeat(120)}`);
  await h.flush();
  const size = statSync(join(dir, CAPTURE_HISTORY_FILE)).size;
  assert.ok(size <= CAPTURE_SEARCH_LIMITS.historyBytes, `${size}`);
  const again = await createCaptureHistory({ dir, remember: () => true, log: quiet });
  assert.ok(again.list().length > 0);
});

// ── Recomprobación (Codex) ────────────────────────────────────────────────────────────────────────────────

test("lo que llega mientras se escribe no se da por escrito: un borrado concurrente sigue pendiente y llega al disco", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("uno");
  h.addSearch("dos");
  await h.flush();
  const id = h.list().find((e) => e.text === "uno")!.id;
  h.addSearch("tres");
  // Escritura de «tres» en marcha; el borrado y otra alta llegan durante ella.
  const writing = h.flush();
  const removing = h.remove(id);
  h.addSearch("cuatro");
  await writing;
  await removing;
  await h.flush();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text).sort(), ["cuatro", "dos", "tres"]);
});

test("carpeta privada como enlace con separador final: tampoco se lee ni se borra el destino", async () => {
  const outside = mkdtempSync(join(root, "fuera-"));
  writeFileSync(join(outside, CAPTURE_HISTORY_FILE), JSON.stringify({ v: 1, entries: [{ id: "0123456789abcdef", kind: "search", text: "ajeno", at: 1 }] }));
  const dir = fresh();
  symlinkSync(outside, dir);
  const h = await createCaptureHistory({ dir: `${dir}/`, remember: () => true, log: quiet });
  assert.deepEqual(h.list(), []);
  await assert.rejects(h.clear());
  assert.ok(existsSync(join(outside, CAPTURE_HISTORY_FILE)));
});

test("con el disco fallando lo pendiente no crece sin tope y, al volver, se escribe lo último", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("base");
  await h.flush();
  chmodSync(dir, 0o500);
  try {
    for (let i = 0; i < 2000; i++) h.addSearch(`q${i % 50}`);
    await h.flush();
  } finally {
    chmodSync(dir, 0o700);
  }
  await h.flush();
  const texts = fileOf(dir).entries.map((e) => e.text);
  assert.equal(texts.length, 51);
  assert.equal(texts[0], "q49");
});

// ── Tercera revisión: un solo escritor por carpeta privada ─────────────────────────────────────────────────

test("otra instancia con la misma carpeta lee pero no escribe: lo suyo queda en memoria y no puede borrar lo guardado", async () => {
  const dir = fresh();
  const a = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  a.addSearch("de a");
  await a.flush();
  const b = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  assert.deepEqual(b.list().map((e) => e.text), ["de a"]);
  b.addSearch("de b");
  await b.flush();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["de a"], "b nunca escribe");
  await assert.rejects(b.clear(), (e: unknown) => e instanceof CaptureHistoryError && e.message === CAPTURE_HISTORY_NOT_OWNER);
  await assert.rejects(b.remove(b.list().find((e) => e.text === "de a")!.id), (e: unknown) => e instanceof CaptureHistoryError);
  // Lo de b se queda en su memoria (y nunca en disco).
  b.addSearch("de b otra");
  assert.ok(b.list().some((e) => e.text === "de b otra"));
  // El dueño vacía; b no lo repone después.
  await a.clear();
  b.addSearch("tarde");
  await b.flush();
  assert.equal(existsSync(join(dir, CAPTURE_HISTORY_FILE)), false);
  await a.close();
  assert.equal(existsSync(join(dir, CAPTURE_HISTORY_LOCK)), false, "el dueño suelta el candado al cerrar");
});

test("candado de un proceso muerto se retira; uno vivo nunca por antigüedad; solo lo suelta su dueño", async () => {
  const dir = fresh();
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, CAPTURE_HISTORY_LOCK), JSON.stringify({ pid: 999_999, token: "muerto" }));
  const dead = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0, alive: () => false });
  dead.addSearch("hola");
  await dead.flush();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["hola"]);
  await dead.close();

  const dir2 = fresh();
  mkdirSync(dir2, { mode: 0o700 });
  const lockPath = join(dir2, CAPTURE_HISTORY_LOCK);
  writeFileSync(lockPath, JSON.stringify({ pid: 4242, token: "vivo" }));
  // Viejo, pero su proceso vive: sigue siendo suyo.
  const old = new Date(Date.now() - 3_600_000);
  utimesSync(lockPath, old, old);
  const other = await createCaptureHistory({ dir: dir2, remember: () => true, log: quiet, writeDelayMs: 0, alive: () => true });
  other.addSearch("x");
  await other.flush();
  assert.equal(existsSync(join(dir2, CAPTURE_HISTORY_FILE)), false);
  await other.close();
  assert.equal(JSON.parse(readFileSync(lockPath, "utf8")).token, "vivo", "no suelta un candado ajeno");
});

test("el dueño vacía aunque el archivo no se pueda leer (no hace falta leerlo para borrarlo)", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("a");
  h.addSearch("b");
  await h.flush();
  chmodSync(join(dir, CAPTURE_HISTORY_FILE), 0o000);
  await h.clear();
  assert.equal(existsSync(join(dir, CAPTURE_HISTORY_FILE)), false);
  // Quitar una entrada tampoco lee: escribe la memoria del dueño.
  h.addSearch("c");
  h.addSearch("d");
  await h.flush();
  chmodSync(join(dir, CAPTURE_HISTORY_FILE), 0o000);
  await h.remove(h.list().find((e) => e.text === "c")!.id);
  chmodSync(join(dir, CAPTURE_HISTORY_FILE), 0o600);
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["d"]);
});

test("con el disco fallando la memoria no crece: el tope es el de la lista (sin cola de operaciones)", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("base");
  await h.flush();
  chmodSync(dir, 0o500);
  try {
    for (let i = 0; i < 1500; i++) h.addSearch(`distinta ${i}`);
    await h.flush();
    assert.equal(h.list().length, CAPTURE_SEARCH_LIMITS.historyEntries);
  } finally {
    chmodSync(dir, 0o700);
  }
  await h.flush();
  assert.equal(fileOf(dir).entries.length, CAPTURE_SEARCH_LIMITS.historyEntries);
  assert.equal(fileOf(dir).entries[0]!.text, "distinta 1499");
});

// ── Cuarta revisión ───────────────────────────────────────────────────────────────────────────────────────

test("un lector al que se le rechazó borrar no borra ni escribe al cerrar, aunque el dueño ya haya cerrado", async () => {
  const dir = fresh();
  const a = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  a.addSearch("de a");
  await a.flush();
  let remember = false;
  const b = await createCaptureHistory({ dir, remember: () => remember, log: quiet, writeDelayMs: 0 });
  b.addSearch("efímera de b");
  await assert.rejects(b.clear(), (e: unknown) => e instanceof CaptureHistoryError);
  remember = true;
  b.addSearch("de b");
  await a.close();
  await b.close();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["de a"]);
});

test("quien abre después de un vaciado no repone su copia del arranque: guarda solo lo suyo sobre el disco de ahora", async () => {
  const dir = fresh();
  const a = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 60_000 });
  a.addSearch("vieja");
  await a.flush();
  const b = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 60_000 });
  b.addSearch("de b");
  await a.clear();
  await a.close();
  await b.close();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["de b"]);
});

test("dos `remove` seguidos durante una escritura que falla: ninguno devuelve «ok» sin haber llegado al disco", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("secreta");
  h.addSearch("otra");
  await h.flush();
  const id = h.list().find((e) => e.text === "secreta")!.id;
  chmodSync(dir, 0o500);
  try {
    const results = await Promise.allSettled([h.remove(id), h.remove(id)]);
    assert.deepEqual(results.map((r) => r.status), ["rejected", "rejected"]);
  } finally {
    chmodSync(dir, 0o700);
  }
  await h.remove(id);
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["otra"]);
});

test("un archivo ilegible al arrancar no se sustituye: al guardar se vuelve a leer y se conserva", async () => {
  const dir = fresh();
  const a = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  a.addSearch("valiosa");
  await a.close();
  chmodSync(join(dir, CAPTURE_HISTORY_FILE), 0o000);
  const b = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  assert.deepEqual(b.list(), []);
  b.addSearch("nueva");
  // Aún ilegible: no se escribe encima.
  await b.flush();
  chmodSync(join(dir, CAPTURE_HISTORY_FILE), 0o600);
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["valiosa"]);
  // Legible otra vez: se carga y se le añade lo nuevo.
  b.addSearch("nueva 2");
  await b.flush();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text).sort(), ["nueva", "nueva 2", "valiosa"]);
  await b.close();
});

test("un candado que otro aspirante sustituyó deja de ser nuestro: no se escribe", async () => {
  const dir = fresh();
  const h = await createCaptureHistory({ dir, remember: () => true, log: quiet, writeDelayMs: 0 });
  h.addSearch("uno");
  await h.flush();
  writeFileSync(join(dir, CAPTURE_HISTORY_LOCK), JSON.stringify({ pid: 4242, token: "otro" }));
  h.addSearch("dos");
  await h.flush();
  assert.deepEqual(fileOf(dir).entries.map((e) => e.text), ["uno"]);
});
