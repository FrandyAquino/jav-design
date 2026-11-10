import { MAX_IMPORT_MESSAGE_BYTES } from "../../../src/core/editorProtocol.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { connect, importDocumentText, type ImportedDocument } from "../../../src/editor/services/net.ts";
import type { FileLike } from "../../../src/editor/state/importFiles.ts";
import {
  IMPORT_TOAST_GROUP,
  JAV_HEAD_BYTES,
  MAX_JAV_FILES,
  MAX_JAV_FILE_BYTES,
  REASON_NOT_JAV,
  REASON_OFFLINE,
  REASON_TOO_BIG,
  TOO_MANY_JAV,
  failureSummary,
  ignoredMessage,
  importJavFiles,
  importSummary,
  isImportingJav,
  javName,
  looksLikeJav,
  onImportingJav,
  progressMessage,
  readJavFile,
  splitJavFiles,
} from "../../../src/editor/state/importJav.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";

const JAV = '{\n  "format": "jav",\n  "version": 2,\n  "name": "Proyecto Jav",\n  "pages": []\n}';
const PNG = "\u0089PNG\r\n\u001a\n....";

function file(name: string, content: string, size = content.length): FileLike {
  return {
    name,
    size,
    slice: (start = 0, end = content.length) => ({ text: async () => content.slice(start, end) }),
    text: async () => content,
  };
}

/** Archivo que falla la prueba si se lee entero (o, con `head: false`, si se mira la cabecera). */
function untouchable(name: string, size: number, head = true): FileLike {
  return {
    name,
    size,
    slice: () => ({ text: async () => (head ? JAV : assert.fail("no debe mirarse la cabecera")) }),
    text: async () => assert.fail("no debe leerse"),
  };
}

const asFiles = (files: FileLike[]) => files as unknown as File[];
const doc = (name: string, dropped: string[] = [], droppedCount = dropped.length): ImportedDocument => ({ id: name.toLowerCase(), name, dropped, droppedCount });

test("constantes del contrato", () => {
  assert.equal(MAX_JAV_FILES, 10);
  assert.equal(MAX_JAV_FILE_BYTES, 20 * 1024 * 1024);
  assert.equal(JAV_HEAD_BYTES, 4096);
  assert.equal(IMPORT_TOAST_GROUP, "jav-import");
  assert.equal(MAX_IMPORT_MESSAGE_BYTES, 24 * 1024 * 1024);
});

test("looksLikeJav: cabecera con `{` y \"format\": \"jav\"", () => {
  assert.equal(looksLikeJav(JAV), true);
  assert.equal(looksLikeJav(`\uFEFF${JAV}`), true);
  assert.equal(looksLikeJav(` \n\t\r\n${JAV}`), true);
  assert.equal(looksLikeJav('{"format":"jav","pages":[]}'), true);
  assert.equal(looksLikeJav('{ "format"  :   "jav" }'), true);
  assert.equal(looksLikeJav('{"format": "javx"}'), false);
  assert.equal(looksLikeJav('{"name": "x", "pages": []}'), false);
  assert.equal(looksLikeJav('<svg xmlns="http://www.w3.org/2000/svg"><text>"format": "jav"</text></svg>'), false);
  assert.equal(looksLikeJav(PNG), false);
  assert.equal(looksLikeJav(""), false);
  // Más allá de los 4 KB no cuenta.
  assert.equal(looksLikeJav(`{"pad": "${"x".repeat(5000)}", "format": "jav"}`), false);
});

test("javName: sin extensión, una línea, ≤ 120 y de reserva «Importado»", () => {
  assert.equal(javName("proyecto.jav"), "proyecto");
  assert.equal(javName("sin-extension"), "sin-extension");
  assert.equal(javName("copia.txt"), "copia");
  assert.equal(javName("a.b.jav"), "a.b");
  assert.equal(javName("dos\nlíneas\u2028aquí.jav"), "dos líneas aquí");
  assert.equal(javName(".jav"), "Importado");
  assert.equal(javName("   "), "Importado");
  const long = javName(`${"n".repeat(300)}.jav`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith("…"));
});

test("splitJavFiles: por contenido, nunca por extensión", async () => {
  const renamed = file("copia.txt", JAV);
  const fakeJav = file("foto.jav", PNG);
  const real = file("proyecto.jav", `\uFEFF${JAV}`);
  const svg = file("logo.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const broken: FileLike = { name: "x.jav", size: 1, slice: () => ({ text: async () => { throw new Error("no"); } }), text: async () => "" };
  const { javs, others } = await splitJavFiles([renamed, fakeJav, real, svg, broken]);
  assert.deepEqual(javs.map((f) => f.name), ["copia.txt", "proyecto.jav"]);
  assert.deepEqual(others.map((f) => f.name), ["foto.jav", "logo.svg", "x.jav"]);
});

test("splitJavFiles: solo lee la cabecera", async () => {
  let asked = -1;
  const big: FileLike = { name: "g.jav", size: 15_000_000, slice: (_s, e) => ({ text: async () => { asked = e ?? -1; return JAV; } }), text: async () => assert.fail("no debe leerse") };
  const { javs } = await splitJavFiles([big]);
  assert.equal(javs.length, 1);
  assert.equal(asked, JAV_HEAD_BYTES);
});

test("readJavFile: 20 MB + 1 no se lee; lo que no parece .jav (menú) no se lee; sin conexión no se lee", async () => {
  assert.deepEqual(await readJavFile(untouchable("g.jav", MAX_JAV_FILE_BYTES + 1, false), true), { reason: REASON_TOO_BIG });
  assert.deepEqual(await readJavFile({ ...untouchable("foto.png", 10), slice: () => ({ text: async () => PNG }) }, true), { reason: REASON_NOT_JAV });
  useEditor.setState({ connected: false });
  assert.deepEqual(await readJavFile(untouchable("p.jav", 10), true), { reason: REASON_OFFLINE });
});

test("readJavFile: quita el BOM; desde soltar no vuelve a mirar la cabecera", async () => {
  useEditor.setState({ connected: true });
  const f: FileLike = { ...file("p.jav", `\uFEFF${JAV}`), slice: () => ({ text: async () => assert.fail("no debe mirarse") }) };
  assert.deepEqual(await readJavFile(f, false), { text: JAV });
  const bad: FileLike = { ...file("p.jav", JAV), text: async () => { throw new Error("EIO"); } };
  assert.deepEqual(await readJavFile(bad, false), { reason: "no se pudo leer el archivo" });
  useEditor.setState({ connected: false });
});

test("importSummary: uno, con descartes, varios y duraciones", () => {
  assert.equal(importSummary([]), null);
  assert.deepEqual(importSummary([doc("Proyecto Jav")]), { message: "Documento importado: «Proyecto Jav»", duration: 4000 });
  assert.deepEqual(importSummary([doc("Proyecto Jav", ["fill: url(javascript:x)"])]), {
    message: "Documento importado: «Proyecto Jav» · 1 valor no válido descartado",
    tip: "Valores descartados:\nfill: url(javascript:x)",
    duration: 8000,
  });
  const three = importSummary([doc("Proyecto Jav", ["a", "b", "c"])])!;
  assert.equal(three.message, "Documento importado: «Proyecto Jav» · 3 valores no válidos descartados");
  assert.equal(three.tip, "Valores descartados:\na\nb\nc");
  assert.deepEqual(importSummary([doc("Uno"), doc("Dos"), doc("Proyecto Jav")]), { message: "3 documentos importados · abierto «Proyecto Jav»", duration: 4000 });
});

test("importSummary: varios con descartes, tip por documento y tope de 20 con «y N más»", () => {
  const s = importSummary([doc("Uno", ["a", "b"]), doc("Dos"), doc("Tres", ["c", "d", "e"], 5)])!;
  assert.equal(s.message, "3 documentos importados · abierto «Tres» · 7 valores no válidos descartados");
  assert.equal(s.tip, "Valores descartados:\nUno: 2 valores descartados\na\nb\nTres: 5 valores descartados\nc\nd\ne\ny 2 más");
  assert.equal(s.duration, 8000);

  const values = Array.from({ length: 50 }, (_, i) => `v${i}`);
  const big = importSummary([doc("Grande", values, 1234)])!;
  const lines = big.tip!.split("\n");
  assert.equal(lines.length, 1 + 20 + 1);
  assert.equal(lines[1], "v0");
  assert.equal(lines[20], "v19");
  assert.equal(lines[21], "y 1214 más");

  const two = importSummary([doc("A", values.slice(0, 18)), doc("B", ["x", "y", "z"], 3)])!.tip!.split("\n");
  // A muestra 18; a B solo le quedan 2 de los 20.
  assert.deepEqual(two.slice(-4), ["B: 3 valores descartados", "x", "y", "y 1 más"]);
});

test("failureSummary, ignoredMessage y progressMessage: copy exacto", () => {
  assert.equal(failureSummary([]), null);
  assert.equal(failureSummary([{ file: "x.jav", reason: "pesa más de 20 MB" }]), "No se pudo importar «x.jav»: pesa más de 20 MB");
  assert.equal(
    failureSummary([{ file: "a.jav", reason: "no es un documento .jav" }, { file: "b.jav", reason: "el archivo no es un documento Jav (JSON inválido)" }]),
    "No se pudieron importar 2 archivos: «a.jav» (no es un documento .jav) · «b.jav» (el archivo no es un documento Jav (JSON inválido))",
  );
  assert.equal(failureSummary([{ file: "a\nb.jav", reason: "línea 1\nlínea 2" }]), "No se pudo importar «a b.jav»: línea 1 línea 2");
  assert.equal(ignoredMessage(1), "Se ignoró 1 archivo que no es .jav. Suéltalo por separado.");
  assert.equal(ignoredMessage(2), "Se ignoraron 2 archivos que no son .jav. Suéltalos por separado.");
  assert.equal(progressMessage(0, 1, "proyecto.jav"), "Importando «proyecto.jav»…");
  assert.equal(progressMessage(1, 3, "proyecto.jav"), "Importando 2 de 3: «proyecto.jav»…");
});

test("importJavFiles: 11 archivos no lee ninguno ni se marca como importando", async () => {
  const files = Array.from({ length: 11 }, (_, i) => untouchable(`d${i}.jav`, 10, false));
  let changes = 0;
  const off = onImportingJav(() => changes++);
  await importJavFiles(asFiles(files), "menu");
  off();
  assert.equal(useEditor.getState().error, TOO_MANY_JAV);
  assert.equal(changes, 0);
  assert.equal(isImportingJav(), false);
});

test("importJavFiles: sin conexión, un solo aviso rojo con todos y sin leer nada", async () => {
  useEditor.setState({ connected: false, error: null });
  let changes = 0;
  const off = onImportingJav(() => changes++);
  await importJavFiles(asFiles([untouchable("grande.jav", MAX_JAV_FILE_BYTES + 1, false), untouchable("p.jav", 10)]), "menu");
  off();
  assert.equal(useEditor.getState().error, "No se pudieron importar 2 archivos: «grande.jav» (pesa más de 20 MB) · «p.jav» (no hay conexión con el servidor)");
  assert.equal(changes, 2, "pasa a importando y vuelve");
  assert.equal(isImportingJav(), false);
});

test("importDocumentText sin conexión rechaza con el motivo", async () => {
  await assert.rejects(importDocumentText(JAV, "p"), { message: "no hay conexión con el servidor" });
});

/** WebSocket falso para `connect()`: guarda lo enviado y deja contestar a mano. */
class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  reply(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

test("flujo con servidor: uno detrás de otro, error de uno no para al resto, tope de 24 MB y conexión perdida", async (t) => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "127.0.0.1:4573" };
  const dispose = connect();
  t.after(() => {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
  });
  const ws = FakeSocket.last!;
  ws.open();
  assert.equal(useEditor.getState().connected, true);
  const imports = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref: string; name: string; content: string }).filter((m) => m.type === "doc:import");

  // Responde cada `doc:import` en cuanto sale: el primero bien (con descartes), el segundo con error.
  const answer = async (n: number, msg: (ref: string) => unknown) => {
    while (imports().length < n) await new Promise((r) => setTimeout(r, 1));
    ws.reply(msg(imports()[n - 1]!.ref));
  };
  useEditor.setState({ error: null });
  useToasts.setState({ toasts: [] });
  const run = importJavFiles(asFiles([file("uno.jav", `\uFEFF${JAV}`), file("roto.jav", '{"format": "jav", "pages": ['), file("foto.png", PNG)]), "menu");
  assert.equal(isImportingJav(), true);
  await answer(1, (ref) => ({ type: "doc:imported", ref, ok: true, id: "proyecto-jav", name: "Proyecto Jav", dropped: ["a", "b"], droppedCount: 2 }));
  await answer(2, (ref) => ({ type: "doc:imported", ref, ok: false, error: "el archivo no es un documento Jav (JSON inválido)" }));
  await run;
  assert.equal(isImportingJav(), false);
  const sent = imports();
  assert.equal(sent.length, 2, "foto.png no se envía");
  assert.equal(sent[0]!.name, "uno");
  assert.equal(sent[0]!.content, JAV, "sin BOM");
  assert.equal(sent[1]!.name, "roto");
  const toast = useToasts.getState().toasts.find((x) => x.group === IMPORT_TOAST_GROUP)!;
  assert.equal(toast.message, "Documento importado: «Proyecto Jav» · 2 valores no válidos descartados");
  assert.equal(toast.duration, 8000);
  assert.equal(
    useEditor.getState().error,
    "No se pudieron importar 2 archivos: «roto.jav» (el archivo no es un documento Jav (JSON inválido)) · «foto.png» (no es un documento .jav)",
  );

  // Mensaje de más de 24 MB: no se envía nada.
  const before = ws.sent.length;
  await assert.rejects(importDocumentText("x".repeat(MAX_IMPORT_MESSAGE_BYTES), "g"), { message: "es demasiado grande para enviarlo al servidor (máx. 24 MB)" });
  // Multibyte: menos caracteres que el tope pero más bytes.
  await assert.rejects(importDocumentText("ñ".repeat(MAX_IMPORT_MESSAGE_BYTES / 2), "g"), { message: "es demasiado grande para enviarlo al servidor (máx. 24 MB)" });
  assert.equal(ws.sent.length, before);

  // El `ref` real ocupa su hueco aunque el contenido traiga el mismo texto que el hueco; la respuesta lo empareja.
  const slot = "00000000-0000-0000-0000-000000000000";
  const tricky = importDocumentText(`{"x":"${slot}"}`, "hueco");
  const last = imports().at(-1)!;
  assert.match(last.ref, /^[0-9a-f-]{36}$/);
  assert.notEqual(last.ref, slot);
  assert.equal(last.content, `{"x":"${slot}"}`);
  ws.reply({ type: "doc:imported", ref: last.ref, ok: true, id: "hueco", name: "hueco" });
  assert.equal((await tricky).id, "hueco");

  // Se cae el socket con una importación pendiente.
  const pending = importDocumentText(JAV, "p");
  ws.readyState = 3;
  ws.onclose?.();
  await assert.rejects(pending, { message: "se perdió la conexión antes de confirmarlo; revisa la lista de documentos" });
});
