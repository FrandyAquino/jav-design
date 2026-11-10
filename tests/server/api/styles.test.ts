import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { STYLE_IDS } from "../../../src/core/library/styles/index.ts";
import { STYLE_TAGS } from "../../../src/core/library/styles/types.ts";
import { styleVariables } from "../../../src/core/library/styles/variables.ts";
import { EDITORIAL } from "../../../src/core/library/styles/data/editorial.ts";
import type { Variable } from "../../../src/core/model/types.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { createStyleRpc } from "../../../src/server/api/styles.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

/** Lee una ruta dentro de un valor JSON sin `any`. */
const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-styles-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Prueba", "blank");
  await store.activate(id);
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const vars = async () => (await store.get()).variables;
const ids = (list: unknown) => (list as { id: string }[]).map((s) => s.id);

test("listStyles: los 11 en orden, filtro por etiqueta, query sin acentos, sin resultados y applied", async () => {
  const all = await rpc.listStyles({});
  assert.deepEqual(ids(at(all, "styles")), [...STYLE_IDS]);
  assert.equal(at(all, "total"), 11);
  assert.equal(at(all, "applied"), null);
  assert.deepEqual((at(all, "tags") as { tag: string }[]).map((t) => t.tag), [...STYLE_TAGS]);
  const first = at(all, "styles", 0) as Record<string, unknown>;
  assert.deepEqual(Object.keys(first).sort(), ["defaultMode", "description", "fonts", "id", "name", "swatch", "tags", "whenToUse"]);
  assert.equal((first.swatch as string[]).length, 4);

  assert.ok(ids(at(await rpc.listStyles({ tag: "dashboard" }), "styles")).includes("dashboard"));
  assert.deepEqual(ids(at(await rpc.listStyles({ query: "EDITORIÁL" }), "styles"))[0], "editorial");
  const none = await rpc.listStyles({ query: "zzz" });
  assert.deepEqual(none, { styles: [], total: 0, tags: at(all, "tags"), applied: null });
  await assert.rejects(rpc.listStyles({ tag: "nada" }), { message: `etiqueta desconocida "nada"; disponibles: ${STYLE_TAGS.join(", ")}` });

  await rpc.applyStyle({ style: "editorial" });
  assert.equal(at(await rpc.listStyles({}), "applied"), "editorial");
});

test("getStyle: detalle completo con variables idénticas a las que escribe applyStyle, sin tocar el documento", async () => {
  const before = await store.get();
  const activity = store.activity.length;
  const detail = await rpc.getStyle({ style: "editorial" });
  for (const k of ["composition", "avoid", "imagery", "recipes", "shadows", "tokens", "variables", "palette", "fonts"]) assert.ok(at(detail, k), `falta ${k}`);
  assert.equal(Object.keys(at(detail, "recipes") as object).length, 6);
  assert.ok((at(detail, "imagery", "prompts") as string[]).length >= 2);
  assert.equal(await store.get(), before, "getStyle no cambia el documento");
  assert.equal(store.activity.length, activity);

  await rpc.applyStyle({ style: "editorial" });
  const written = await vars();
  const expected = at(detail, "variables") as Record<string, Variable>;
  for (const [name, v] of Object.entries(expected)) assert.deepEqual(written[name], v, name);

  await assert.rejects(rpc.getStyle({ style: "nada" }), { message: `estilo desconocido "nada"; disponibles: ${STYLE_IDS.join(", ")}` });
  await assert.rejects(rpc.getStyle({ style: "constructor" }), /estilo desconocido "constructor"/);
  await assert.rejects(rpc.getStyle({}), { message: 'falta el parámetro "style"' });
});

test("applyStyle: un commit con el feed «Estilo «Editorial»» y un deshacer lo revierte entero", async () => {
  const id = store.active;
  const before = await vars();
  const activity = store.activity.length;
  const res = await rpc.applyStyle({ style: "editorial", agent: "Prueba" });
  assert.equal(at(res, "ok"), true);
  assert.equal(at(res, "style"), "editorial");
  assert.equal((at(res, "added") as string[]).length, Object.keys(styleVariables(EDITORIAL)).length);
  assert.deepEqual(at(res, "replaced"), []);
  assert.deepEqual(at(res, "skipped"), []);
  assert.match(at(res, "next") as string, /\$style\.\*/);
  assert.equal(store.activity.length, activity + 1);
  assert.equal(store.activity.at(-1)?.summary, "Estilo «Editorial»");
  assert.equal(store.activity.at(-1)?.agent, "Prueba");

  // Las jav.* siguen intactas.
  const after = await vars();
  for (const [name, v] of Object.entries(before)) assert.deepEqual(after[name], v, name);

  assert.equal(store.undo(id, "Tú"), true);
  assert.deepEqual(await vars(), before);
  assert.equal(store.undo(id, "Tú"), false, "un solo paso de deshacer");
});

test("applyStyle: getVariables devuelve los colores con axis modo y values.oscuro", async () => {
  await rpc.applyStyle({ style: "editorial" });
  const res = await rpc.getVariables({});
  const bg = at(res, "variables", "style.bg") as Variable;
  assert.equal(bg.type, "color");
  assert.equal(bg.axis, "modo");
  assert.equal(bg.value, EDITORIAL.palette.claro.bg);
  assert.equal(bg.values?.oscuro, EDITORIAL.palette.oscuro.bg);
});

test("applyStyle: no pisa una style.* editada a mano y vuelve a añadir la borrada", async () => {
  await rpc.applyStyle({ style: "editorial" });
  await rpc.setVariables({ variables: { "style.ink": { type: "color", value: "#123456" }, "style.muted": null } });
  const res = await rpc.applyStyle({ style: "editorial" });
  assert.deepEqual(at(res, "added"), ["style.muted"]);
  assert.ok((at(res, "skipped") as string[]).includes("style.ink"));
  const v = await vars();
  assert.equal(v["style.ink"].value, "#123456");
  assert.equal(v["style.muted"].value, EDITORIAL.palette.claro.muted);
});

test("applyStyle: mismo estilo completo → unchanged sin commit ni paso de deshacer", async () => {
  const id = store.active;
  await rpc.applyStyle({ style: "editorial" });
  const doc = await store.get();
  const activity = store.activity.length;
  const res = await rpc.applyStyle({ style: "editorial" });
  assert.equal(at(res, "unchanged"), true);
  assert.deepEqual(at(res, "added"), []);
  assert.equal(store.activity.length, activity);
  assert.equal(await store.get(), doc);
  assert.equal(store.undo(id, "Tú"), true);
  assert.equal(store.undo(id, "Tú"), false, "solo el primer apply dejó paso de deshacer");
});

test("applyStyle: otro estilo sin overwrite falla con el copy exacto y no toca el documento", async () => {
  await rpc.applyStyle({ style: "editorial" });
  const doc = await store.get();
  const activity = store.activity.length;
  await assert.rejects(rpc.applyStyle({ style: "bento" }), {
    message: "el documento ya usa el estilo «Editorial» (variable style.id); pasa overwrite: true para cambiarlo por «Bento» (se reescriben las variables style.*)",
  });
  // overwrite solo cuenta si es exactamente true.
  await assert.rejects(rpc.applyStyle({ style: "bento", overwrite: "true" }), /ya usa el estilo «Editorial»/);
  assert.equal(await store.get(), doc);
  assert.equal(store.activity.length, activity);
});

test("applyStyle: un style.id desconocido se trata como otro estilo, en una línea", async () => {
  await rpc.setVariables({ variables: { "style.id": { type: "string", value: "mio" } } });
  await assert.rejects(rpc.applyStyle({ style: "noir" }), /^Error: el documento ya usa el estilo «mio» \(variable style\.id\); pasa overwrite: true para cambiarlo por «Noir»/);
});

test("applyStyle con overwrite: cambia de estilo, solo style.*, avisa de las sobrantes sin borrarlas", async () => {
  await rpc.applyStyle({ style: "dashboard" });
  const before = await vars();
  const res = await rpc.applyStyle({ style: "bento", overwrite: true });
  const v = await vars();
  assert.equal(v["style.id"].value, "bento");
  assert.ok((at(res, "replaced") as string[]).includes("style.bg"));
  assert.ok(v["style.chart.1"], "las sobrantes se quedan");
  assert.ok((at(res, "warnings") as string[]).includes("«style.chart.1» es del estilo anterior y «Bento» no la usa: se deja como está"));
  assert.equal(store.activity.at(-1)?.summary, "Estilo «Bento» (reemplaza «Dashboard»)");
  for (const [name, value] of Object.entries(before)) if (!name.startsWith("style.")) assert.deepEqual(v[name], value, name);
});

test("applyStyle: estilo desconocido o sin parámetro, con el copy de la spec", async () => {
  await assert.rejects(rpc.applyStyle({ style: "nada" }), { message: `estilo desconocido "nada"; disponibles: ${STYLE_IDS.join(", ")}` });
  await assert.rejects(rpc.applyStyle({ style: "__proto__" }), /estilo desconocido/);
  await assert.rejects(rpc.applyStyle({}), { message: 'falta el parámetro "style"' });
});

test("batch con fontFamily $style.font.display no avisa de fuente y exportReact la incluye en googleHref", async () => {
  await rpc.applyStyle({ style: "editorial" });
  const res = await rpc.batch({
    ops: [
      { op: "insert", node: { type: "frame", id: "hero", name: "Hero", width: 400, height: 200, fill: "$style.bg", children: [
        { type: "text", id: "hero-title", text: "Hola", fontFamily: "$style.font.display", fontSize: "$style.text.size.h2", color: "$style.ink" },
      ] } },
    ],
  });
  assert.deepEqual((at(res, "warnings") as string[]).filter((w) => /fuente/.test(w)), []);
  const exp = await rpc.exportReact({ id: "hero" });
  const href = at(exp, "fonts", "googleHref") as string;
  assert.match(href, /Instrument\+Serif/);
});

test("applyStyle y batch concurrentes no se pisan", async () => {
  await Promise.all([
    rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "a", name: "a", width: 10, height: 10 } }] }),
    rpc.applyStyle({ style: "noir" }),
    rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "b", name: "b", width: 10, height: 10 } }] }),
  ]);
  const doc = await store.get();
  const roots = doc.pages[0].children.map((n) => n.id);
  assert.ok(roots.includes("a") && roots.includes("b"));
  assert.equal(doc.variables["style.id"].value, "noir");
});

test("createStyleRpc usa el docId y la cola que recibe", async () => {
  const other = await store.create("Otro", "blank");
  const queued: string[] = [];
  const styles = createStyleRpc({
    store,
    docId: (p) => (typeof p.docId === "string" ? p.docId : store.active),
    exclusive: async (id, fn) => {
      queued.push(id);
      return fn();
    },
  });
  await styles.applyStyle({ style: "lujo", docId: other });
  assert.deepEqual(queued, [other]);
  assert.equal((await store.get(other)).variables["style.id"].value, "lujo");
  assert.equal(Object.hasOwn((await store.get()).variables, "style.id"), false);
  assert.equal((await styles.listStyles({ docId: other })).applied, "lujo");
});

// ── Zonas de agentes en paralelo (spec 021 · D4): applyStyle escribe variables compartidas ──

test("applyStyle con zona → rechazo sin commit; sin zona o como «Tú», igual que antes", async () => {
  const docId = store.active;
  const zrpc = createRpc(store, bridge, new AttachmentStore(dir), {
    zoneOf: (agent, d) => (agent.split(" · ")[0] === "Nova" && d === docId ? { zoneId: "z1", name: "Nova · Cabecera" } : null),
  });
  const before = await store.get(docId);
  await assert.rejects(zrpc.applyStyle({ agent: "Nova · Diseñador", style: "editorial" }), {
    message: "Mientras trabaja en paralelo, Nova no puede aplicar estilos: las variables style.* y los temas los comparten los demás agentes.",
  });
  await assert.rejects(zrpc.applyStyle({ agent: "Nova · Diseñador", style: "editorial", overwrite: true }), /no puede aplicar estilos/);
  assert.equal(await store.get(docId), before, "no hubo commit");
  // Estilo inexistente: el error de siempre va antes que la zona (no revela nada nuevo).
  await assert.rejects(zrpc.applyStyle({ agent: "Nova · Diseñador", style: "nada" }), /nada/);
  const res = await zrpc.applyStyle({ agent: "Lumen · Diseñador", style: "editorial" });
  assert.equal(at(res, "ok"), true);
  assert.ok(Object.keys(await vars()).some((k) => k.startsWith("style.")));
  assert.equal(at(await zrpc.applyStyle({ agent: "Tú", style: "editorial" }), "unchanged"), true);
});

test("createStyleRpc sin zoneOf: applyStyle de cualquier firma funciona", async () => {
  const exclusive = <T>(_id: string, fn: () => Promise<T> | T) => Promise.resolve(fn());
  const srpc = createStyleRpc({ store, docId: () => store.active, exclusive });
  assert.equal((await srpc.applyStyle({ agent: "Nova · Diseñador", style: "editorial" })).ok, true);
});

test("createStyleRpc con documento de grupo: otra firma de grupo se rechaza antes de la cola y su error manda", async () => {
  const other = await store.create("Otro", "blank");
  const asked: string[] = [];
  let queued = 0;
  const exclusive = <T>(_id: string, fn: () => Promise<T> | T) => {
    queued++;
    return Promise.resolve(fn());
  };
  const groupDocOf = (agent: string) => {
    asked.push(agent);
    return agent.startsWith("Nova") ? other : null;
  };
  const srpc = createStyleRpc({ store, docId: () => store.active, exclusive, guards: createGuards(store, { groupDocOf }) });
  const before = await store.get();
  await assert.rejects(srpc.applyStyle({ agent: "Nova · Diseñador", style: "editorial" }), /Nova solo puede trabajar en «Otro»/);
  assert.equal(queued, 0);
  assert.equal(await store.get(), before);
  assert.equal((await srpc.applyStyle({ agent: "Tú", style: "editorial" })).ok, true);
  assert.deepEqual(asked, ["Nova · Diseñador", "Tú"]);
});

// ── Crítico de variantes (spec 019 · V6): applyStyle con firma de solo lectura ──

test("createStyleRpc con solo lectura: el juez no aplica estilos (antes de validar y de la cola); el resto, igual", async () => {
  const asked: string[] = [];
  let queued = 0;
  const exclusive = <T>(_id: string, fn: () => Promise<T> | T) => {
    queued++;
    return Promise.resolve(fn());
  };
  const readOnlyOf = (agent: string) => {
    asked.push(agent);
    return agent === "Iris · Crítico";
  };
  const srpc = createStyleRpc({ store, docId: () => store.active, exclusive, guards: createGuards(store, { readOnlyOf }) });
  const before = await store.get();
  const message = "El Crítico de variantes solo puede mirar: no cambia el documento.";
  await assert.rejects(srpc.applyStyle({ agent: "Iris · Crítico", style: "editorial" }), { message });
  await assert.rejects(srpc.applyStyle({ agent: "Iris · Crítico", style: "nada", overwrite: true }), { message });
  assert.equal(queued, 0);
  assert.equal(await store.get(), before, "no hubo commit");
  // Leer sí.
  assert.equal((await srpc.getStyle({ agent: "Iris · Crítico", style: "editorial" })).id, "editorial");
  assert.equal((await srpc.listStyles({ agent: "Iris · Crítico" })).applied, null);
  assert.equal((await srpc.applyStyle({ agent: "Tú", style: "editorial" })).ok, true);
  assert.deepEqual(asked, ["Iris · Crítico", "Iris · Crítico", "Tú"]);
});

test("createRpc pasa readOnlyOf a applyStyle", async () => {
  const jrpc = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  const before = await store.get();
  await assert.rejects(jrpc.applyStyle({ agent: "Iris · Crítico", style: "editorial" }), /El Crítico de variantes solo puede mirar/);
  assert.equal(await store.get(), before);
  assert.equal(at(await jrpc.applyStyle({ agent: "Lumen · Diseñador", style: "editorial" }), "ok"), true);
});
