import { publishMeasuredBoxes } from "../../../src/editor/lib/canvasMount.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { connect } from "../../../src/editor/services/net.ts";
import { captureViewOf } from "../../../src/editor/services/captureClient.ts";
import { captureStateMessageFor } from "../../../src/server/editor/captureMessages.ts";
import { useEditor } from "../../../src/editor/state/store.ts";
import { exitWebLive, freeWebSpot, reproduceWebFrame, resetWebFrameSize, startWebLive, syncWebFrameUrl, useWebFrame, webFrameResized, webLayersBusy } from "../../../src/editor/state/webFrame.ts";

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() { FakeSocket.last = this; }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}

const web = { url: "https://ejemplo.com/inicio", device: "desktop" as const };

test("frame web: al salir, la dirección solo se guarda en el frame dueño del turno (documento, página e id)", () => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location, editor: useEditor.getState() };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:4573", port: "4573", hostname: "localhost" };
  const dispose = connect();
  try {
    const ws = FakeSocket.last!;
    ws.open();
    const doc = blankDocument("Web");
    const page = doc.pages[0]!;
    page.children = [{ id: "w", type: "frame", width: 1440, height: 900, web, children: [] }];
    doc.pages.push({ id: "p2", name: "Otra", children: [{ id: "w2", type: "frame", web, children: [] }] });
    useEditor.setState({ doc, docId: "a", pageId: page.id, selection: [], connected: true });
    const ops = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((m) => m.type === "ops");
    const owner = { docId: "a", pageId: page.id, rootId: "w", url: web.url };

    // Otra ventana/documento con los mismos ids (una copia): nunca se toca.
    useEditor.setState({ docId: "b" });
    assert.equal(syncWebFrameUrl(owner, "https://ejemplo.com/precios"), false);
    useEditor.setState({ docId: "a" });
    // El id en otra página no es el frame del turno.
    assert.equal(syncWebFrameUrl({ ...owner, rootId: "w2" }, "https://ejemplo.com/precios"), false);
    // Solo la forma canónica confirmada (nunca la etiqueta «host/ruta», ni consulta, ni credenciales, ni otro esquema).
    for (const url of ["ejemplo.com/precios", "https://ejemplo.com/precios?token=1", "https://u:p@ejemplo.com/", "http://127.0.0.1:4573/", null]) {
      assert.equal(syncWebFrameUrl(owner, url), false, String(url));
    }
    // Otra persona cambió la dirección guardada mientras la web estaba viva: gana su edición.
    assert.equal(syncWebFrameUrl({ ...owner, url: "https://ejemplo.com/antes" }, "https://ejemplo.com/precios"), false);
    assert.equal(ops().length, 0);
    // http se conserva tal cual (no se convierte en https) y la ruta larga entera.
    const long = `http://ejemplo.com/${"z".repeat(600)}`;
    assert.equal(syncWebFrameUrl(owner, long), true);
    const sent = ops().at(-1)!;
    assert.equal(sent.docId, "a");
    assert.equal(sent.page, page.id);
    assert.deepEqual((sent.ops as { props: { web: unknown } }[])[0]!.props.web, { url: long, device: "desktop" });
    assert.equal((sent.ops as { expectedWeb: string }[])[0]!.expectedWeb, JSON.stringify(web), "el servidor compara la dirección anterior");
  } finally {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    useEditor.setState(saved.editor, true);
  }
});

test("frame web: cada entrada en vivo es un turno nuevo; salir sin vista integrada no espera", () => {
  const saved = useEditor.getState();
  try {
    const doc = blankDocument("Web");
    doc.pages[0]!.children = [{ id: "w", type: "frame", width: 1440, height: 900, web, children: [] }];
    useEditor.setState({ doc, docId: "a", pageId: doc.pages[0]!.id, selection: [], connected: true });
    assert.equal(startWebLive("w"), true);
    const first = useWebFrame.getState().live!.generation;
    exitWebLive();
    assert.equal(useWebFrame.getState().live, null, "sin vista integrada se sale al momento");
    startWebLive("w");
    assert.ok(useWebFrame.getState().live!.generation > first);
  } finally {
    useWebFrame.setState({ live: null });
    useEditor.setState(saved, true);
  }
});

test("frame web: capture:state lleva la dirección confirmada canónica, separada de la etiqueta", () => {
  const long = `http://ejemplo.com/${"z".repeat(900)}`;
  const body = captureStateMessageFor({ state: "open", url: `ejemplo.com/${"z".repeat(900)}`, href: long }, "desktop");
  assert.equal(body.frameUrl, long, "esquema y ruta entera");
  assert.ok(String(body.url).length < long.length, "la etiqueta sigue recortada");
  // Nunca consulta, fragmento ni credenciales hacia el editor.
  assert.equal(captureStateMessageFor({ state: "open", url: "e.com/", href: "https://e.com/a?q=1#x" }, "desktop").frameUrl, "https://e.com/a");
  assert.equal(captureStateMessageFor({ state: "open", url: "e.com/", href: null }, "desktop").frameUrl ?? null, null);
  assert.equal(captureStateMessageFor({ state: "open", url: "e.com/", href: "https://e.com/" }, "headed").frameUrl ?? null, null);
  // El editor vuelve a exigir la forma canónica.
  const view = (frameUrl: unknown) => captureViewOf({ type: "capture:state", state: "open", url: "e.com/", source: "desktop", embedded: true, frameUrl });
  assert.equal(view("https://e.com/a")!.frameUrl, "https://e.com/a");
  for (const bad of ["https://e.com/a?x=1", "e.com/a", "https://u:p@e.com/", 3]) assert.equal(view(bad)!.frameUrl ?? null, null, String(bad));
});

test("frame web: «Abrir en una pestaña» rechaza literales link-local, reservados, privados y 0.0.0.0 en puertos normales", async () => {
  const { openWebFrameTab, webFrameTabProblem } = await import("../../../src/editor/state/webFrame.ts");
  const g = globalThis as unknown as { location: unknown };
  const saved = g.location;
  g.location = { protocol: "http:", host: "localhost:4573", port: "4573", hostname: "localhost" };
  try {
    const opened: string[] = [];
    const open = (u: string, t: string, f: string) => { opened.push(`${u} ${t} ${f}`); };
    for (const url of ["http://169.254.169.254/", "http://169.254.169.254:8080/latest", "http://[fe80::1]/", "http://240.0.0.1/", "http://192.168.1.1/", "http://10.0.0.2:3000/", "http://100.64.0.1/", "http://localhost:4573/", "http://127.0.0.1:5173/"]) {
      assert.ok(webFrameTabProblem(url), url);
      assert.equal(openWebFrameTab(url, open), false, url);
    }
    assert.equal(opened.length, 0);
    for (const url of ["https://ejemplo.com/precios", "http://localhost:3000/app", "http://8.8.8.8/"]) {
      assert.equal(webFrameTabProblem(url), null, url);
      assert.equal(openWebFrameTab(url, open), true, url);
    }
    assert.deepEqual(opened.map((o) => o.split(" ").slice(1).join(" ")), Array(3).fill("_blank noopener,noreferrer"));
  } finally {
    g.location = saved;
  }
});

test("un frame web nuevo no tapa lo que hay: centrado si cabe y, si no, a la derecha de todo", () => {
  const doc = blankDocument("Sitio");
  const page = doc.pages[0]!;
  page.children = [
    { id: "a", type: "frame", x: 0, y: 0, width: 400, height: 800, children: [] },
    { id: "b", type: "frame", x: 500, y: 40, width: 400, height: 800, children: [] },
  ];
  const size = { width: 1000, height: 600 };
  assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 450, y: 400 }), { x: 980, y: 40, moved: true });
  assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 450, y: 2000 }), { x: -50, y: 1700, moved: false });
  page.children = [];
  assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 0, y: 0 }), { x: -500, y: -300, moved: false });
});

test("frame web nuevo: una raíz girada ocupa su caja visual, no la caja sin girar", () => {
  const doc = blankDocument("Girada");
  const page = doc.pages[0]!;
  // 1000×100 a 90°: en pantalla es una columna de 100×1000 centrada en (500, 50).
  page.children = [{ id: "g", type: "frame", x: 0, y: 0, width: 1000, height: 100, rotation: 90, children: [] }];
  const size = { width: 200, height: 200 };
  assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 500, y: 400 }), { x: 630, y: -450, moved: true });
  assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 100, y: 50 }), { x: 0, y: -50, moved: false });
});

test("frame web nuevo: la caja medida por el lienzo ya lleva el giro y no se vuelve a girar", () => {
  const doc = blankDocument("Medida");
  const page = doc.pages[0]!;
  const g = { id: "g", type: "frame" as const, x: 0, y: 0, width: 1000, height: 100, rotation: 90, children: [] };
  page.children = [g];
  const size = { width: 200, height: 200 };
  const before = freeWebSpot(doc, page.id, size, { x: 500, y: 400 });
  publishMeasuredBoxes(new Map([["g", { node: page.children[0]!, box: { x: 450, y: -450, w: 100, h: 1000 } }]]));
  try { assert.deepEqual(freeWebSpot(doc, page.id, size, { x: 500, y: 400 }), before); }
  finally { publishMeasuredBoxes(new Map()); }
});

test("reproducir en el lienzo: solo elige la copia con la colocación confirmada y sin nada a medias", async () => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location, editor: useEditor.getState() };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:4573", port: "4573", hostname: "localhost" };
  const dispose = connect();
  const tick = () => new Promise((r) => setTimeout(r, 0));
  try {
    const ws = FakeSocket.last!;
    ws.open();
    const messages = (type: string) => ws.sent.map((s) => JSON.parse(s) as Record<string, any>).filter((m) => m.type === type);
    const run = async (answer: { ok: boolean }, meanwhile = () => {}) => {
      const doc = blankDocument("Web");
      const page = doc.pages[0]!;
      page.children = [{ id: "w", type: "frame", x: 0, y: 0, width: 1440, height: 900, web, children: [] }];
      useEditor.setState({ doc, docId: "a", pageId: page.id, selection: ["w"], connected: true, editingText: null });
      assert.equal(reproduceWebFrame("w"), true);
      // Ya llega en las coordenadas previstas: que coincidan no demuestra que la colocación se aceptara.
      const next = structuredClone(doc);
      next.pages[0]!.children.push({ id: "copia", type: "frame", x: 1520, y: 0, width: 1440, height: 900, children: [] });
      useEditor.setState({ doc: next });
      ws.onmessage!({ data: JSON.stringify({ type: "web:imported", ref: messages("web:import").at(-1)!.ref, ok: true, id: "copia", nodes: 1 }) });
      await tick();
      const op = messages("ops").at(-1)!;
      assert.equal(op.ops[0].id, "copia");
      assert.deepEqual(useEditor.getState().selection, ["w"], "sin confirmar no se toca la selección");
      meanwhile();
      ws.onmessage!({ data: JSON.stringify({ type: "ops:result", ref: op.ref, ...answer }) });
      await tick();
      return useEditor.getState().selection;
    };
    assert.deepEqual(await run({ ok: true }), ["copia"]);
    assert.deepEqual(await run({ ok: false }), ["w"], "rechazada");
    assert.deepEqual(await run({ ok: true }, () => useEditor.setState({ editingText: "w" })), ["w"], "escribiendo");
  } finally {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    useEditor.setState(saved.editor, true);
  }
});

test("frame web: «Tamaño real» devuelve el frame redimensionado al tamaño de su dispositivo en un solo lote", () => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location, editor: useEditor.getState() };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:4573", port: "4573", hostname: "localhost" };
  const dispose = connect();
  try {
    const ws = FakeSocket.last!;
    ws.open();
    const doc = blankDocument("Web");
    const page = doc.pages[0]!;
    page.children = [
      { id: "w", type: "frame", width: 1992, height: 1432, web, children: [] },
      { id: "ok", type: "frame", width: 1440, height: 900, web, children: [] },
      { id: "f", type: "frame", width: 1992, height: 1432, children: [] },
    ];
    useEditor.setState({ doc, docId: "a", pageId: page.id, selection: [], connected: true });
    const ops = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((m) => m.type === "ops");
    assert.equal(webFrameResized(page.children[0]), true);
    assert.equal(webFrameResized(page.children[1]), false, "ya mide lo del dispositivo");
    assert.equal(webFrameResized(page.children[2]), false, "un frame normal no es un frame web");
    resetWebFrameSize("ok");
    resetWebFrameSize("f");
    assert.equal(ops().length, 0);
    resetWebFrameSize("w");
    const sent = ops();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.ops, [{ op: "update", id: "w", props: { width: 1440, height: 900 } }]);
    // Cada dispositivo vuelve a su propio tamaño y basta con que cambie un eje; nunca toca `web`.
    page.children.push({ id: "m", type: "frame", width: 390, height: 1200, web: { ...web, device: "mobile" }, children: [] });
    useEditor.setState({ doc: { ...doc } });
    assert.equal(webFrameResized(page.children[3]), true);
    resetWebFrameSize("m");
    assert.deepEqual(ops().at(-1)!.ops, [{ op: "update", id: "m", props: { width: 390, height: 844 } }]);
    // Un id que no existe no manda nada.
    resetWebFrameSize("nadie");
    assert.equal(ops().length, 2);
  } finally {
    dispose();
    g.WebSocket = saved.ws;
    g.location = saved.location;
    useEditor.setState(saved.editor, true);
  }
});

test("frame web: «Capas» con la web viva aún sin página lista no cae a la importación aislada sin sesión", () => {
  const g = globalThis as unknown as { WebSocket: unknown; location: unknown };
  const saved = { ws: g.WebSocket, location: g.location, editor: useEditor.getState() };
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:4573", port: "4573", hostname: "localhost" };
  const dispose = connect();
  try {
    const ws = FakeSocket.last!;
    ws.open();
    const doc = blankDocument("Web");
    const page = doc.pages[0]!;
    page.children = [
      { id: "w", type: "frame", width: 1440, height: 900, web, children: [] },
      { id: "otro", type: "frame", width: 1440, height: 900, web, children: [] },
    ];
    useEditor.setState({ doc, docId: "a", pageId: page.id, selection: [], connected: true });
    const imports = () => ws.sent.map((s) => JSON.parse(s) as Record<string, unknown>).filter((m) => m.type === "web:import");
    assert.equal(startWebLive("w"), true);
    assert.ok(webLayersBusy("w"), "la vista no puede tomar la página todavía");
    assert.equal(reproduceWebFrame("w"), false);
    assert.equal(imports().length, 0, "sin importación aislada");
    assert.equal(useWebFrame.getState().importing, null);
    // Otro frame que no está vivo sigue por la importación aislada.
    assert.equal(webLayersBusy("otro"), null);
    assert.equal(reproduceWebFrame("otro"), true);
    assert.equal(imports().length, 1);
  } finally {
    dispose();
    useWebFrame.setState({ live: null, importing: null });
    g.WebSocket = saved.ws;
    g.location = saved.location;
    useEditor.setState(saved.editor, true);
  }
});
