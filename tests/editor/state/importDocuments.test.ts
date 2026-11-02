import assert from "node:assert/strict";
import { test } from "node:test";
import { runFigJob } from "../../../src/editor/services/figWorker.ts";
import { connect } from "../../../src/editor/services/net.ts";
import {
  MAX_DOCUMENT_FILES, importDocumentFiles, isImportingDocuments, onImportingDocuments, type DocumentFileLike,
} from "../../../src/editor/state/importDocuments.ts";
import { isImportingFig, setImportingFig, type FigConverter } from "../../../src/editor/state/importFig.ts";
import { IMPORT_BUSY, IMPORT_TOAST_GROUP, TOO_MANY_JAV } from "../../../src/editor/state/importJav.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { useToasts } from "../../../src/editor/state/toasts.ts";
import { figCanvas, figFile, sampleMessage } from "../../helpers/figFixtures.ts";

const JAV = '{"format": "jav", "version": 2, "name": "Notas", "pages": []}';
const buf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

function bytesFile(name: string, bytes: Uint8Array, size = bytes.length): DocumentFileLike {
  const text = () => new TextDecoder().decode(bytes);
  return {
    name,
    size,
    slice: (s = 0, e = bytes.length) => ({ arrayBuffer: async () => buf(bytes.slice(s, e)), text: async () => new TextDecoder().decode(bytes.slice(s, e)) }),
    text: async () => text(),
    arrayBuffer: async () => buf(bytes),
  };
}
const textFile = (name: string, content: string) => bytesFile(name, new TextEncoder().encode(content));
function untouchable(name: string): DocumentFileLike {
  return {
    name,
    size: 10,
    slice: () => ({ arrayBuffer: async () => assert.fail("no debe leerse"), text: async () => assert.fail("no debe leerse") }),
    text: async () => assert.fail("no debe leerse"),
    arrayBuffer: async () => assert.fail("no debe leerse"),
  };
}

/** Conversión de verdad (la lógica del worker), sin worker. */
const convert: FigConverter = async (bytes, fileName) => {
  const res = await runFigJob({ id: 1, kind: "file", bytes, fileName });
  if (!res.ok || res.kind !== "file") throw new Error(res.ok ? "?" : res.error);
  return res;
};

test("tope de 10 por gesto y ocupado: no se lee nada", async () => {
  assert.equal(MAX_DOCUMENT_FILES, 10);
  useEditor.setState({ error: null, connected: true });
  await importDocumentFiles(Array.from({ length: 11 }, (_, i) => untouchable(`d${i}.fig`)), "menu", convert);
  assert.equal(useEditor.getState().error, TOO_MANY_JAV);
  assert.equal(isImportingDocuments(), false);

  setImportingFig(true);
  useEditor.setState({ error: null });
  await importDocumentFiles([untouchable("a.fig")], "menu", convert);
  assert.equal(useEditor.getState().error, IMPORT_BUSY);
  setImportingFig(false);
});

test("sin conexión: .fig y .jav fallan sin leerse enteros, un solo aviso rojo", async () => {
  useEditor.setState({ error: null, connected: false });
  let changes = 0;
  const off = onImportingDocuments(() => changes++);
  const fig = bytesFile("diseño.fig", figCanvas(sampleMessage()));
  const guarded: DocumentFileLike = { ...fig, arrayBuffer: async () => assert.fail("no debe leerse sin conexión") };
  await importDocumentFiles([guarded, textFile("notas.jav", JAV)], "menu", convert);
  off();
  assert.equal(useEditor.getState().error, "No se pudieron importar 2 archivos: «diseño.fig» (no hay conexión con el servidor) · «notas.jav» (no hay conexión con el servidor)");
  assert.equal(changes, 2, "pasa a importando y vuelve");
  assert.equal(isImportingFig(), false);
});

/** WebSocket falso para `connect()`: guarda lo enviado y deja contestar. */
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
  reply(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

test("enruta por contenido y de uno en uno: .fig (ZIP y en bruto) y .jav en su orden; un resumen y un aviso rojo", async (t) => {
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
  ws.readyState = 1;
  ws.onopen?.();
  const imports = () => ws.sent.map((s) => JSON.parse(s) as { type: string; ref: string; name: string; content: string }).filter((m) => m.type === "doc:import");
  const answer = async (n: number, msg: (ref: string, name: string) => unknown) => {
    while (imports().length < n) await new Promise((r) => setTimeout(r, 1));
    const m = imports()[n - 1]!;
    ws.reply(msg(m.ref, m.name));
  };
  useEditor.setState({ error: null });
  useToasts.setState({ toasts: [] });

  const files = [
    bytesFile("diseño.fig", figFile(sampleMessage(), { fileName: "Design System" })),
    textFile("notas.txt", JAV), // .jav por contenido aunque se llame .txt
    bytesFile("antiguo.png", figCanvas(sampleMessage(), { messageCompression: "deflate" })), // .fig en bruto llamado .png
    bytesFile("pizarra.fig", new TextEncoder().encode("fig-jam.xxxxxxxx")),
    textFile("foto.txt", "hola"),
  ];
  const run = importDocumentFiles(files, "menu", convert);
  assert.equal(isImportingDocuments(), true);
  await answer(1, (ref, name) => ({ type: "doc:imported", ref, ok: true, id: "ds", name, dropped: [], droppedCount: 0 }));
  await answer(2, (ref) => ({ type: "doc:imported", ref, ok: true, id: "notas", name: "Notas", dropped: ["x"], droppedCount: 1 }));
  await answer(3, (ref, name) => ({ type: "doc:imported", ref, ok: true, id: "antiguo", name, dropped: [], droppedCount: 0 }));
  await run;
  assert.equal(isImportingDocuments(), false);

  const sent = imports();
  assert.deepEqual(sent.map((m) => m.name), ["Design System", "notas", "antiguo"]);
  // Lo que viaja de un .fig es un documento .jav completo (lo valida el servidor).
  const first = JSON.parse(sent[0]!.content) as { format: string; pages: { name: string }[] };
  assert.equal(first.format, "jav");
  assert.deepEqual(first.pages.map((p) => p.name), ["Portada", "Componentes"]);
  assert.equal(sent[1]!.content, JAV);

  const toast = useToasts.getState().toasts.find((x) => x.group === IMPORT_TOAST_GROUP)!;
  assert.match(toast.message, /^3 documentos importados · abierto «antiguo»( · \d+ avisos?)? · 1 valor no válido descartado$/);
  assert.equal(toast.duration, 8000);
  assert.equal(
    useEditor.getState().error,
    "No se pudieron importar 2 archivos: «pizarra.fig» (es un archivo de FigJam; solo se importan archivos de diseño de Figma) · «foto.txt» (no es un documento .jav)",
  );

  // Uno solo: «Figma importado: «…» · 2 páginas».
  useToasts.setState({ toasts: [] });
  const one = importDocumentFiles([bytesFile("x.fig", figFile(sampleMessage(), { fileName: "Muestra" }))], "drop", convert);
  await answer(4, (ref, name) => ({ type: "doc:imported", ref, ok: true, id: "m", name, dropped: [], droppedCount: 0 }));
  await one;
  const single = useToasts.getState().toasts.find((x) => x.group === IMPORT_TOAST_GROUP)!;
  assert.match(single.message, /^Figma importado: «Muestra» · 2 páginas/);
});
