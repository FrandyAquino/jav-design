import assert from "node:assert/strict";
import { test } from "node:test";
import * as mirror from "../../../src/editor/services/audienceMirror.ts";
import { mirrorAttributes, mirrorHeadNodes, syncHead } from "../../../src/editor/services/audienceMirror.ts";
import { openPopup } from "../../../src/editor/services/audiencePopup.ts";
import { AUDIENCE_NAME, createAudienceService, type AudienceEnv } from "../../../src/editor/services/audienceWindow.ts";

// ── DOM mínimo: solo lo que usa el servicio ──────────────────────────────────────────

class FakeNode {
  parentNode: FakeEl | null = null;
  ownerDocument!: FakeDoc;
  get previousSibling(): FakeNode | null {
    const list = this.parentNode?.childNodes ?? [];
    return list[list.indexOf(this) - 1] ?? null;
  }
  get nextSibling(): FakeNode | null {
    const list = this.parentNode?.childNodes ?? [];
    const i = list.indexOf(this);
    return i < 0 ? null : (list[i + 1] ?? null);
  }
  remove() {
    const p = this.parentNode;
    if (!p) return;
    p.childNodes.splice(p.childNodes.indexOf(this), 1);
    this.parentNode = null;
    p.ownerDocument.mutate(p);
  }
}

class FakeEl extends FakeNode {
  attrs = new Map<string, string>();
  childNodes: FakeNode[] = [];
  text = "";
  style: Record<string, string> = {};
  inserts = 0;
  constructor(public localName: string, doc: FakeDoc) {
    super();
    this.ownerDocument = doc;
  }
  get children() {
    return this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl);
  }
  get attributes() {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  get href() {
    const h = this.attrs.get("href");
    return h ? new URL(h, "http://localhost:5173/").href : "";
  }
  get textContent() {
    return this.text;
  }
  set textContent(v: string) {
    this.text = v;
    this.ownerDocument.mutate(this);
  }
  getAttribute(n: string) {
    return this.attrs.get(n) ?? null;
  }
  hasAttribute(n: string) {
    return this.attrs.has(n);
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
    this.ownerDocument.mutate(this);
  }
  removeAttribute(n: string) {
    this.attrs.delete(n);
    this.ownerDocument.mutate(this);
  }
  appendChild(n: FakeNode) {
    return this.insertBefore(n, null);
  }
  insertBefore(n: FakeNode, ref: FakeNode | null) {
    n.remove();
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n);
    else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    this.inserts++;
    this.ownerDocument.mutate(this);
    return n;
  }
  replaceChildren() {
    for (const c of [...this.childNodes]) c.remove();
  }
}

type Observed = { target: FakeEl; cb: () => void };

class FakeDoc {
  documentElement: FakeEl;
  head: FakeEl;
  body: FakeEl;
  title = "";
  observers: Observed[] = [];
  constructor() {
    this.documentElement = new FakeEl("html", this);
    this.head = new FakeEl("head", this);
    this.body = new FakeEl("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(name: string) {
    return new FakeEl(name, this);
  }
  importNode(src: FakeEl, deep: boolean): FakeEl {
    const el = new FakeEl(src.localName, this);
    for (const [k, v] of src.attrs) el.attrs.set(k, v);
    el.text = src.text;
    if (deep) for (const c of src.children) el.appendChild(this.importNode(c, true));
    return el;
  }
  /** Simula el MutationObserver de forma síncrona: basta para ver que sigue los cambios. */
  mutate(el: FakeEl) {
    for (const o of this.observers) {
      for (let n: FakeEl | null = el; n; n = n.parentNode) if (n === o.target) o.cb();
    }
  }
}

class FakeWin {
  closed = false;
  focused = 0;
  listeners = new Map<string, Set<() => void>>();
  location = { href: "about:blank" };
  top: FakeWin = this;
  self: FakeWin = this;
  opened: FakeWin | null = null;
  openCalls: unknown[][] = [];
  constructor(public document: FakeDoc) {}
  addEventListener(t: string, f: () => void) {
    (this.listeners.get(t) ?? this.listeners.set(t, new Set()).get(t)!).add(f);
  }
  removeEventListener(t: string, f: () => void) {
    this.listeners.get(t)?.delete(f);
  }
  fire(t: string) {
    for (const f of [...(this.listeners.get(t) ?? [])]) f();
  }
  count(t: string) {
    return this.listeners.get(t)?.size ?? 0;
  }
  focus() {
    this.focused++;
  }
  close() {
    this.closed = true;
    this.fire("pagehide");
  }
  open(...args: unknown[]) {
    this.openCalls.push(args);
    return this.opened;
  }
}

function makeObserverClass(docs: FakeDoc[]) {
  let disconnected = 0;
  class FakeObserver {
    mine: Observed[] = [];
    constructor(private cb: () => void) {}
    observe(target: FakeEl) {
      const o = { target, cb: this.cb };
      this.mine.push(o);
      target.ownerDocument.observers.push(o);
    }
    disconnect() {
      disconnected++;
      for (const d of docs) d.observers = d.observers.filter((o) => !this.mine.includes(o));
    }
  }
  return { FakeObserver, disconnects: () => disconnected };
}

function setup() {
  const editorDoc = new FakeDoc();
  const host = new FakeWin(editorDoc);
  const popupDoc = new FakeDoc();
  const popup = new FakeWin(popupDoc);
  host.opened = popup;
  const { FakeObserver, disconnects } = makeObserverClass([editorDoc]);
  const env = { window: host, MutationObserver: FakeObserver } as unknown as AudienceEnv;
  const svc = createAudienceService(() => env, () => mirror);
  const el = (name: string, attrs: Record<string, string> = {}, text = "") => {
    const e = editorDoc.createElement(name);
    for (const [k, v] of Object.entries(attrs)) e.attrs.set(k, v);
    e.text = text;
    return e;
  };
  return { editorDoc, host, popupDoc, popup, svc, el, disconnects };
}

const asHead = (e: FakeEl) => e as unknown as HTMLHeadElement;
const names = (els: FakeEl[]) => els.map((e) => `${e.localName}:${e.getAttribute("id") ?? e.getAttribute("href") ?? e.getAttribute("data-jav-font") ?? ""}`);

// ── mirrorHeadNodes ──────────────────────────────────────────────────────────────────

test("mirrorHeadNodes: hojas enlazadas y <style>, en orden; nada más", () => {
  const { editorDoc, el } = setup();
  const head = editorDoc.head;
  head.appendChild(el("meta", { charset: "utf-8" }));
  head.appendChild(el("title", {}, "Jav"));
  head.appendChild(el("link", { rel: "stylesheet", href: "/assets/index.css" }));
  head.appendChild(el("link", { rel: "icon", href: "/brand/icon.png" }));
  head.appendChild(el("link", { rel: "modulepreload", href: "/assets/x.js" }));
  head.appendChild(el("script", { type: "module", src: "/assets/index.js" }));
  head.appendChild(el("style", { id: "jav-doc-fonts" }, "@font-face{}"));
  head.appendChild(el("style", { "data-jav-font": "roboto" }, "@font-face{}"));
  head.appendChild(el("link", { rel: "Alternate StyleSheet", href: "/b.css" }));
  const got = mirrorHeadNodes(asHead(head)) as unknown as FakeEl[];
  assert.deepEqual(names(got), ["link:/assets/index.css", "style:jav-doc-fonts", "style:roboto", "link:/b.css"]);
  assert.equal(got[0], head.children[2], "devuelve los originales, sin clonar");
});

// ── syncHead ─────────────────────────────────────────────────────────────────────────

test("syncHead: copia, sigue cambios de texto, quita lo que desaparece y no mueve lo que ya está", () => {
  const { editorDoc, popupDoc, el } = setup();
  const src = editorDoc.head;
  const css = el("link", { rel: "stylesheet", href: "/assets/index.css" });
  const fonts = el("style", { id: "jav-doc-fonts" }, "a");
  src.appendChild(css);
  src.appendChild(fonts);
  const target = popupDoc.head;
  const copies = new Map();
  syncHead(asHead(src), asHead(target), copies);
  assert.deepEqual(names(target.children), ["link:http://localhost:5173/assets/index.css", "style:jav-doc-fonts"]);
  const linkClone = target.children[0]!;
  assert.equal(linkClone.ownerDocument, popupDoc, "importado en el documento de la ventana");

  fonts.textContent = "b";
  const google = el("style", { "data-jav-font": "roboto" }, "r");
  src.appendChild(google);
  const inserts = target.inserts;
  syncHead(asHead(src), asHead(target), copies);
  assert.equal(target.children[0], linkClone, "la hoja enlazada no se vuelve a crear");
  assert.deepEqual(target.children.map((c) => c.textContent), ["", "b", "r"]);
  assert.equal(target.inserts - inserts, 2, "solo entran la copia nueva de fuentes y la de Google");

  fonts.remove();
  syncHead(asHead(src), asHead(target), copies);
  assert.deepEqual(names(target.children), ["link:http://localhost:5173/assets/index.css", "style:roboto"]);
  assert.equal(copies.size, 2);
});

test("syncHead: un estilo nuevo en medio queda en su sitio", () => {
  const { editorDoc, popupDoc, el } = setup();
  const a = el("style", { id: "a" });
  const c = el("style", { id: "c" });
  editorDoc.head.appendChild(a);
  editorDoc.head.appendChild(c);
  const copies = new Map();
  syncHead(asHead(editorDoc.head), asHead(popupDoc.head), copies);
  editorDoc.head.insertBefore(el("style", { id: "b" }), c);
  syncHead(asHead(editorDoc.head), asHead(popupDoc.head), copies);
  assert.deepEqual(names(popupDoc.head.children), ["style:a", "style:b", "style:c"]);
  editorDoc.head.insertBefore(el("style", { id: "z" }), a);
  const title = popupDoc.createElement("title");
  popupDoc.head.insertBefore(title, popupDoc.head.children[0]!);
  syncHead(asHead(editorDoc.head), asHead(popupDoc.head), copies);
  assert.deepEqual(names(popupDoc.head.children), ["title:", "style:z", "style:a", "style:b", "style:c"]);
});

// ── mirrorAttributes ─────────────────────────────────────────────────────────────────

test("mirrorAttributes: solo class y data-*; quita los data-* que ya no están", () => {
  const { editorDoc, popupDoc } = setup();
  const from = editorDoc.body;
  const to = popupDoc.body;
  from.attrs.set("class", "bg-canvas");
  from.attrs.set("data-theme", "light");
  from.attrs.set("style", "color: red");
  from.attrs.set("onclick", "x()");
  to.attrs.set("data-motion", "reduce");
  to.attrs.set("lang", "es");
  mirrorAttributes(from as unknown as Element, to as unknown as Element);
  assert.deepEqual(Object.fromEntries(to.attrs), { lang: "es", class: "bg-canvas", "data-theme": "light" });
});

// ── Servicio ─────────────────────────────────────────────────────────────────────────

test("abre con el nombre fijo, prepara la ventana y sigue head, html y body en vivo", () => {
  const { svc, host, popup, popupDoc, editorDoc, el } = setup();
  editorDoc.head.appendChild(el("link", { rel: "stylesheet", href: "/assets/index.css" }));
  editorDoc.documentElement.attrs.set("data-theme", "dark");
  popupDoc.body.appendChild(popupDoc.createElement("p")); // resto de una sesión anterior
  const h = svc.open();
  assert.ok(h);
  assert.deepEqual(host.openCalls, [["", AUDIENCE_NAME, "popup,width=1280,height=720"]]);
  assert.equal(popupDoc.title, "Presentación · Jav Design");
  assert.equal(popupDoc.documentElement.style.backgroundColor, "black");
  assert.equal(popupDoc.body.children.length, 1);
  assert.equal(h.root, popupDoc.body.children[0] as unknown as HTMLElement);
  assert.ok(popupDoc.body.children[0]!.hasAttribute("data-jav-audience-root"));
  assert.equal(popupDoc.documentElement.getAttribute("data-theme"), "dark");
  assert.equal(popupDoc.head.children.length, 1);

  editorDoc.head.appendChild(el("style", { id: "jav-doc-fonts" }, "@font-face{}"));
  editorDoc.body.setAttribute("data-motion", "reduce");
  assert.equal(popupDoc.head.children.length, 2, "el observador copia lo que llega en caliente");
  assert.equal(popupDoc.body.getAttribute("data-motion"), "reduce");
  assert.equal(svc.current(), h);
  assert.equal(popup.focused, 0);
});

test("una sola ventana: abrir otra vez la enfoca y devuelve la misma", () => {
  const { svc, host, popup } = setup();
  const a = svc.open();
  const b = svc.open();
  assert.equal(a, b);
  assert.equal(host.openCalls.length, 1);
  assert.equal(popup.focused, 1);
});

test("bloqueada: null si window.open devuelve null, lanza, vuelve cerrada o estamos en un iframe", () => {
  const blocked = setup();
  blocked.host.opened = null;
  assert.equal(blocked.svc.open(), null);
  assert.equal(blocked.svc.current(), null);

  const throws = setup();
  throws.host.open = () => {
    throw new Error("bloqueado");
  };
  assert.equal(throws.svc.open(), null);

  const closed = setup();
  closed.popup.closed = true;
  assert.equal(closed.svc.open(), null);

  const framed = setup();
  framed.host.top = new FakeWin(new FakeDoc());
  assert.equal(framed.svc.open(), null);
  assert.equal(framed.host.openCalls.length, 0, "ni siquiera la intenta abrir");

  const crossTop = setup();
  Object.defineProperty(crossTop.host, "top", {
    get() {
      throw new Error("SecurityError");
    },
  });
  assert.equal(crossTop.svc.open(), null);
});

test("una ventana reutilizada que ya no está en blanco no se usa", () => {
  const s = setup();
  s.popup.location.href = "https://example.com/";
  assert.equal(s.svc.open(), null);
  assert.equal(s.popupDoc.title, "", "no se toca");
});

test("la persona la cierra: pagehide de la ventana avisa una vez y suelta todo", () => {
  const { svc, popup, host, editorDoc, popupDoc, el, disconnects } = setup();
  const h = svc.open()!;
  let calls = 0;
  h.onClosed(() => calls++);
  popup.closed = true;
  popup.fire("pagehide");
  popup.fire("pagehide");
  assert.equal(calls, 1);
  assert.equal(svc.current(), null);
  assert.equal(disconnects(), 1);
  assert.equal(host.count("focus") + host.count("pagehide") + popup.count("pagehide"), 0);
  editorDoc.head.appendChild(el("style", {}, "x"));
  assert.equal(popupDoc.head.children.length, 0, "ya no copia");
});

test("cerrada sin pagehide: se detecta al recuperar el foco el editor y al pedir currentAudience", () => {
  const a = setup();
  const h = a.svc.open()!;
  let calls = 0;
  h.onClosed(() => calls++);
  a.popup.closed = true;
  a.host.fire("focus");
  assert.equal(calls, 1);
  assert.equal(a.svc.current(), null);

  const b = setup();
  const hb = b.svc.open()!;
  let gone = 0;
  hb.onClosed(() => gone++);
  b.popup.closed = true;
  assert.equal(b.svc.current(), null);
  assert.equal(gone, 1);
});

test("foco del editor con la ventana abierta no la da por cerrada", () => {
  const s = setup();
  const h = s.svc.open()!;
  let calls = 0;
  h.onClosed(() => calls++);
  s.host.fire("focus");
  assert.equal(calls, 0);
  assert.equal(s.svc.current(), h);
});

test("cerrar desde el editor no avisa a onClosed; pagehide del editor la cierra", () => {
  const a = setup();
  const h = a.svc.open()!;
  let calls = 0;
  h.onClosed(() => calls++);
  a.svc.close();
  assert.equal(a.popup.closed, true);
  assert.equal(calls, 0);
  assert.equal(a.svc.current(), null);

  const b = setup();
  b.svc.open();
  b.host.fire("pagehide");
  assert.equal(b.popup.closed, true);
  assert.equal(b.svc.current(), null);
});

test("quitar un oyente de onClosed funciona; tras cerrar, abrir crea otra", () => {
  const s = setup();
  const h = s.svc.open()!;
  let calls = 0;
  const off = h.onClosed(() => calls++);
  off();
  s.popup.closed = true;
  s.popup.fire("pagehide");
  assert.equal(calls, 0);
  s.popup.closed = false;
  const h2 = s.svc.open();
  assert.ok(h2);
  assert.notEqual(h2, h);
  assert.equal(s.host.openCalls.length, 2);
});

test("sin DOM (Node) no abre nada", () => {
  const svc = createAudienceService(() => null);
  assert.equal(svc.open(), null);
  assert.equal(svc.current(), null);
  svc.close();
});

test("seguridad: el servicio no escribe HTML desde texto", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["audienceWindow.ts", "audienceMirror.ts", "audiencePopup.ts"]) {
    const code = await readFile(new URL(`../../../src/editor/services/${file}`, import.meta.url), "utf8");
    const body = code.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const bad of ["document.write", "innerHTML", "outerHTML", "insertAdjacentHTML", "createContextualFragment", "DOMParser"]) {
      assert.ok(!body.includes(bad), `${file}: ${bad}`);
    }
  }
});

test("adopt: toma la ventana abierta en el gesto; null, cerrada o ya no en blanco → null; la misma dos veces → mismo handle", () => {
  const s = setup();
  assert.equal(s.svc.adopt(null), null);
  const popup = openPopup(s.host as unknown as Window);
  assert.equal(popup, s.popup as unknown as Window);
  assert.deepEqual(s.host.openCalls, [["", AUDIENCE_NAME, "popup,width=1280,height=720"]]);
  assert.equal(s.popupDoc.documentElement.style.backgroundColor, "black", "negro desde el gesto");
  const h = s.svc.adopt(popup)!;
  assert.ok(h);
  assert.equal(s.svc.adopt(popup), h);
  assert.equal(s.svc.current(), h);

  const t = setup();
  t.popup.location.href = "https://otra.example/";
  assert.equal(t.svc.adopt(t.popup as unknown as Window), null);
  t.popup.location.href = "about:blank";
  t.popup.closed = true;
  assert.equal(t.svc.adopt(t.popup as unknown as Window), null);
});

test("cerrada por fuera antes de suscribirse: onClosed avisa al momento; tras cerrar desde el editor, no", () => {
  const a = setup();
  const h = a.svc.open()!;
  a.popup.closed = true;
  a.popup.fire("pagehide");
  let calls = 0;
  h.onClosed(() => calls++);
  assert.equal(calls, 1);

  const b = setup();
  const hb = b.svc.open()!;
  b.svc.close();
  let gone = 0;
  hb.onClosed(() => gone++);
  assert.equal(gone, 0);
});

test("copia diferida: el contenido no se ve hasta la primera copia; cerrada antes de llegar, no copia nada", async () => {
  const s = setup();
  const env = { window: s.host, MutationObserver: makeObserverClass([s.editorDoc]).FakeObserver } as unknown as AudienceEnv;
  let resolve!: (m: typeof mirror) => void;
  const svc = createAudienceService(() => env, () => new Promise<typeof mirror>((r) => (resolve = r)));
  s.editorDoc.head.appendChild(s.el("style", {}, "a{}"));
  const h = svc.open()!;
  assert.equal(h.root.style.visibility, "hidden");
  assert.equal(s.popupDoc.head.children.length, 0);
  resolve(mirror);
  await Promise.resolve();
  assert.equal(h.root.style.visibility, "");
  assert.equal(s.popupDoc.head.children.length, 1);

  const t = setup();
  const env2 = { window: t.host, MutationObserver: makeObserverClass([t.editorDoc]).FakeObserver } as unknown as AudienceEnv;
  let late!: (m: typeof mirror) => void;
  const svc2 = createAudienceService(() => env2, () => new Promise<typeof mirror>((r) => (late = r)));
  t.editorDoc.head.appendChild(t.el("style", {}, "a{}"));
  svc2.open();
  svc2.close();
  late(mirror);
  await Promise.resolve();
  assert.equal(t.popupDoc.head.children.length, 0);
});
