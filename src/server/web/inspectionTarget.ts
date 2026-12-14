// La ruta conserva identidades del DOM del marco principal. Las claves que salen al editor caducan con la elección.
import { randomUUID } from "node:crypto";
import { DESKTOP_CAPTURE_LIMITS, isInspectionKey } from "../../core/editorProtocol.ts";
import { CaptureError } from "./captureSource.ts";
import type { CdpParams } from "./cdp.ts";
import { DESKTOP_MAIN_SESSION, type DesktopConnection } from "./desktopBridge.ts";

export interface InspectionEntry {
  key: string;
  backendNodeId: number;
  tag: string;
  name: string;
  interactive: boolean;
  frameId?: string;
  /** Identidad privada de la cadena de antepasados omitidos antes de esta miga. */
  gapLineage?: string;
}

const record = (value: unknown): CdpParams => value && typeof value === "object" ? value as CdpParams : {};
const call = (c: DesktopConnection, method: string, params: CdpParams) => c.cdp.send(method, params, DESKTOP_MAIN_SESSION);
const tags = new Set("html head body main section article aside nav header footer address h1 h2 h3 h4 h5 h6 hgroup div p span a em strong small i b u s br hr pre code kbd ins del sub sup mark q cite time abbr label input button textarea select option optgroup form fieldset legend output meter progress ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td figure figcaption picture img audio video source track canvas svg g path use circle rect ellipse line polyline polygon text tspan image symbol details summary dialog slot iframe frame object embed blockquote menu search math".split(" "));
const roles = new Set("button link checkbox radio switch tab list listitem navigation main article region dialog banner form heading menu menuitem toolbar".split(" "));
const connected = "Object.getOwnPropertyDescriptor(Node.prototype,'isConnected').get.call(this) && Object.getOwnPropertyDescriptor(Node.prototype,'ownerDocument').get.call(this) === document";
export const INSPECTION_PATH = `function (scope) {
  if (!(${connected})) return [];
  const up = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement').get;
  const path = [];
  for (let n = this; n; n = n.assignedSlot || up.call(n) || n.getRootNode().host) {
    if (path.length === 4096) return [];
    path.push(n);
  }
  path.reverse();
  if (path.length <= ${DESKTOP_CAPTURE_LIMITS.pathDepth}) return path;
  const head = path[1] === document.body ? 2 : 1;
  const tail = path.length - (${DESKTOP_CAPTURE_LIMITS.pathDepth} - head);
  // En este mundo aislado el WeakMap no retiene nodos. La identidad de cada tramo depende también de
  // la de su padre, así que mover cualquier antepasado omitido invalida la ruta aunque sobreviva la hoja.
  const slot = Symbol.for('jav.inspection.lineage');
  // Dos mundos nuevos pueden asignar los mismos números a ramas distintas. La primera lectura
  // sella cada registro con un UUID del servidor, independiente del id numérico reciclable de CDP.
  const memo = globalThis[slot] ??= { scope, nodes: new WeakMap(), next: 0 };
  let parent = 0;
  for (let i = 0; i < tail; i++) {
    const node = path[i];
    let mark = memo.nodes.get(node);
    if (!mark || mark.parent !== parent) {
      mark = { parent, id: ++memo.next };
      memo.nodes.set(node, mark);
    }
    parent = mark.id;
  }
  const shown = path.slice(0,head).concat(path.slice(tail));
  shown.gapBefore = head;
  shown.lineage = parent;
  shown.scope = memo.scope;
  return shown;
}`;

/** elementFromPoint recibe las coordenadas del viewport incluso con scroll anidado. Un iframe devuelve su host. */
export async function hitInspectionTarget(c: DesktopConnection, contextId: number, x: number, y: number, group: string): Promise<InspectionEntry[] | null> {
  // El renderer determina el hit con transforms, scroll y pointer-events. Ante un marco o sombra cerrada conserva
  // el host del documento que también podrá capturar el extractor, sin entrar en otro documento.
  try {
    const hit = await call(c, "DOM.getNodeForLocation", { x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: false, ignorePointerEventsNone: false }).catch(() => ({} as CdpParams));
    const nativeId = hit.backendNodeId;
    let nativeObject: unknown;
    if (typeof nativeId === "number" && Number.isSafeInteger(nativeId) && nativeId > 0) {
      // OOPIF: resolveNode en el mundo principal puede fallar y el hit de ese mundo devolverá su host.
      const resolved = await call(c, "DOM.resolveNode", { backendNodeId: nativeId, executionContextId: contextId, objectGroup: group }).catch(() => ({} as CdpParams));
      nativeObject = record(resolved.object).objectId;
    }
    const raw = await call(c, "Runtime.callFunctionOn", {
      ...(typeof nativeObject === "string" ? { objectId: nativeObject } : { executionContextId: contextId }),
      // Una capa transparente y vacía (enlace estirado, velo, contenedor absoluto) que tapa a un hermano no deja
      // elegir lo que se ve debajo: se salta mientras lo siguiente de la pila no sea su antepasado (entonces el
      // puntero está en su propio hueco y la capa es lo que hay).
      functionDeclaration: `function (x,y) {
        const stack = Document.prototype.elementsFromPoint.call(document,x,y);
        const media = /^(img|svg|video|canvas|picture|input|textarea|select|button|iframe|object|embed|frame)$/;
        const clear = c => c === "transparent" || /^rgba?\\([^)]*,\\s*0(\\.0+)?\\)$/.test(c);
        const empty = e => {
          if (e === document.documentElement || e === document.body || media.test(e.localName) || e.shadowRoot) return false;
          const cs = getComputedStyle(e);
          if (cs.backgroundImage !== "none" || !clear(cs.backgroundColor) || cs.boxShadow !== "none") return false;
          if (parseFloat(cs.borderTopWidth) + parseFloat(cs.borderRightWidth) + parseFloat(cs.borderBottomWidth) + parseFloat(cs.borderLeftWidth) > 0 && !clear(cs.borderTopColor)) return false;
          for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) return false;
          for (const p of ["::before", "::after"]) { const c = getComputedStyle(e, p).content; if (c && c !== "none" && c !== "normal") return false; }
          return true;
        };
        let el = stack[0] || null;
        for (let i = 0; i + 1 < stack.length && i < 16; i++) {
          const next = stack[i + 1];
          if (!empty(stack[i]) || next.contains(stack[i])) break;
          el = next;
        }
        if (!el) el = Document.prototype.elementFromPoint.call(document,x,y);
        for (let i = 0; i < 32 && el && el.shadowRoot; i++) {
          const child = el.shadowRoot.elementFromPoint(x,y);
          if (!child || child === el) break;
          el = child;
        }
        return this === el ? true : el;
      }`,
      arguments: [{ value: x }, { value: y }], objectGroup: group, silent: true,
    });
    if (raw.exceptionDetails) return null;
    const result = record(raw.result);
    if (result.value === true && typeof nativeId === "number" && typeof nativeObject === "string")
      return await inspectionPath(c, contextId, nativeId, group + "-path");
    if (typeof result.objectId !== "string") return null;
    const { backendNodeId } = await describe(c, result.objectId);
    return await inspectionPath(c, contextId, backendNodeId, group + "-path");
  } finally {
    await release(c, group);
  }
}

export function promotedEntry(entries: InspectionEntry[]): InspectionEntry {
  const leaf = entries.at(-1)!;
  if (!/^(?:svg|g|path|use|circle|rect|ellipse|line|polyline|polygon|span|i)$/.test(leaf.tag)) return leaf;
  return entries.findLast(entry => entry.interactive) ?? leaf;
}

// Solo nombres semánticos conocidos pueden salir al editor. Nunca identificadores arbitrarios, texto, valores,
// tokens o nombres de accesibilidad de la página. Chromium pinta el nombre accesible localmente en Overlay.
const SAFE_TOKEN = /^(?:main|hero|pricing|plan|card|button|icon|label|title|content|container|header|footer|nav|menu|toolbar|section|panel|feature|features|product|products|cta|action|actions|primary|secondary|badge|catalog|catalogue|price|grid|row|list|item)(?:-(?:card|grid|list|item|title|icon|button|link|section|primary|secondary|container|content|header|footer|plan|cta|action|actions))?$/;
async function describe(c: DesktopConnection, objectId: string) {
  const node = record((await call(c, "DOM.describeNode", { objectId })).node);
  const id = node.backendNodeId;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw new CaptureError("convert");
  const tag = typeof node.localName === "string" && tags.has(node.localName) ? node.localName : "elemento";
  const attrs = new Map<string, string>();
  if (Array.isArray(node.attributes)) for (let i = 0; i + 1 < Math.min(node.attributes.length, 128); i += 2) {
    const k: unknown = node.attributes[i], v: unknown = node.attributes[i + 1];
    if (typeof k === "string" && typeof v === "string" && ["id", "class", "role", "href"].includes(k)) attrs.set(k, k === "href" ? "" : v.slice(0, 256));
  }
  const idToken = attrs.get("id") ?? "";
  const classToken = attrs.get("class")?.split(/\s+/).find(t => SAFE_TOKEN.test(t));
  const boundary = tag === "iframe" || tag === "frame" ? " (marco)" : Array.isArray(node.shadowRoots) && node.shadowRoots.length ? " (host)" : "";
  const role = attrs.get("role");
  let suffix = boundary || (SAFE_TOKEN.test(idToken) ? "#" + idToken : classToken ? "." + classToken : "");
  if (!suffix && role && roles.has(role) && role !== tag) suffix = " (" + role + ")";
  if (!suffix && tag === "svg") suffix = " (icono)";
  if (!suffix && tag === "path") suffix = " (trazo)";
  if (!suffix && ["div", "section", "article", "span", "elemento"].includes(tag)) {
    const out = await call(c, "Runtime.callFunctionOn", { objectId, returnByValue: true, silent: true,
      functionDeclaration: `function () {
        let n = this, count = 1, scanned = 0;
        while ((n = n.previousElementSibling) && scanned++ < 1024) if (n.localName === this.localName) count++;
        if (scanned > 1024) return 0;
        if (count > 1) return count;
        n = this;
        while ((n = n.nextElementSibling) && scanned++ < 1024) if (n.localName === this.localName) return 1;
        return 0;
      }` });
    const index = record(out.result).value;
    if (typeof index === "number" && Number.isSafeInteger(index) && index > 0 && index <= 1025) suffix = " (" + index + ")";
  }
  const name = tag + suffix;
  const interactive = ["button","input","select","textarea"].includes(tag) || tag === "a" && attrs.has("href") || ["button","link"].includes(attrs.get("role") ?? "");
  const frameId = (tag === "iframe" || tag === "frame") && typeof node.frameId === "string" ? node.frameId : undefined;
  return { backendNodeId: id, tag, name, interactive, frameId };
}

async function release(c: DesktopConnection, objectGroup: string) {
  if (!c.closed()) await call(c, "Runtime.releaseObjectGroup", { objectGroup }).catch(() => {});
}

export async function inspectionConnected(c: DesktopConnection, contextId: number, backendNodeId: number, group: string): Promise<boolean> {
  try {
    const obj = await call(c, "DOM.resolveNode", { backendNodeId, executionContextId: contextId, objectGroup: group });
    const objectId = record(obj.object).objectId;
    if (typeof objectId !== "string") return false;
    const result = await call(c, "Runtime.callFunctionOn", { objectId, functionDeclaration: `function () { return ${connected}; }`, returnByValue: true, silent: true });
    return !result.exceptionDetails && record(result.result).value === true;
  } finally {
    await release(c, group);
  }
}

export async function inspectionPath(c: DesktopConnection, contextId: number, backendNodeId: number, group: string): Promise<InspectionEntry[]> {
  try {
    const obj = await call(c, "DOM.resolveNode", { backendNodeId, executionContextId: contextId, objectGroup: group });
    const objectId = record(obj.object).objectId;
    if (typeof objectId !== "string") throw new CaptureError("canceled");
    const path = await call(c, "Runtime.callFunctionOn", { objectId, functionDeclaration: INSPECTION_PATH, arguments: [{ value: randomUUID() }], objectGroup: group, silent: true });
    const arrayId = record(path.result).objectId;
    if (typeof arrayId !== "string" || path.exceptionDetails) throw new CaptureError("canceled");
    const entries = await readEntries(c, arrayId);
    if (entries.at(-1)?.backendNodeId !== backendNodeId) throw new CaptureError("canceled");
    return entries;
  } finally {
    await release(c, group);
  }
}

async function readEntries(c: DesktopConnection, arrayId: string): Promise<InspectionEntry[]> {
  const props = (await call(c, "Runtime.getProperties", { objectId: arrayId, ownProperties: true })).result;
  if (!Array.isArray(props)) throw new CaptureError("canceled");
  const elements = props.map(record).filter(p => typeof p.name === "string" && /^\d+$/.test(p.name)).sort((a,b) => Number(a.name) - Number(b.name));
  if (elements.length > DESKTOP_CAPTURE_LIMITS.pathDepth) throw new CaptureError("canceled");
  const entries: InspectionEntry[] = await Promise.all(elements.map(async p => {
    const id = record(p.value).objectId;
    if (typeof id !== "string") throw new CaptureError("canceled");
    return { key: randomUUID(), ...await describe(c, id) };
  }));
  const valueOf = (name: string) => record(record(props.find(p => record(p).name === name)).value).value;
  const gap = valueOf("gapBefore");
  const lineage = valueOf("lineage");
  const scope = valueOf("scope");
  if (gap !== undefined || lineage !== undefined || scope !== undefined) {
    if ((gap !== 1 && gap !== 2) || !entries[gap] || typeof lineage !== "number" || !Number.isSafeInteger(lineage) || lineage <= 0 || !isInspectionKey(scope)) throw new CaptureError("canceled");
    entries[gap].gapLineage = scope + "/" + lineage;
  }
  return entries;
}


export async function inspectionBody(c: DesktopConnection, ctx: number, group: string) {
  try {
    const out = await call(c, "Runtime.evaluate", { contextId: ctx, expression: "document.body", objectGroup: group, silent: true });
    const id = record(out.result).objectId;
    if (typeof id !== "string" || out.exceptionDetails) throw new CaptureError("noPage");
    return (await describe(c,id)).backendNodeId;
  } finally { await release(c, group); }
}

export async function inspectionChildren(c: DesktopConnection, ctx: number, parent: number, group: string) {
  try {
    const obj = await call(c, "DOM.resolveNode", { backendNodeId: parent, executionContextId: ctx, objectGroup: group });
    const objectId = record(obj.object).objectId;
    if (typeof objectId !== "string") throw new CaptureError("canceled");
    const fn = `function () {
      const out = [];
      if (!(${connected}) || this.localName === 'iframe' || this.localName === 'frame') return out;
      const assigned = this.localName === 'slot' ? this.assignedElements() : [];
      const source = assigned.length ? assigned : (this.shadowRoot || this).children;
      for (let i = 0; i < Math.min(source.length,1024) && out.length < 32; i++) {
        const n = source[i];
        if ((n.getClientRects().length || n.localName === 'slot') && getComputedStyle(n).visibility === 'visible') out.push(n);
      }
      return out;
    }`;
    const out = await call(c, "Runtime.callFunctionOn", { objectId, functionDeclaration: fn, objectGroup: group, silent: true });
    const arrayId = record(out.result).objectId;
    if (typeof arrayId !== "string" || out.exceptionDetails) throw new CaptureError("canceled");
    return await readEntries(c, arrayId);
  } finally { await release(c, group); }
}

/** Caja del mismo nodo en los dos instantes del gesto. No se bloquea con la geometría de un hover anterior. */
export async function inspectionBox(c: DesktopConnection, contextId: number, backendNodeId: number, group: string) {
  try {
    const resolved = await call(c, "DOM.resolveNode", { backendNodeId, executionContextId: contextId, objectGroup: group });
    const objectId = record(resolved.object).objectId;
    if (typeof objectId !== "string") throw new CaptureError("canceled");
    const result = await call(c, "Runtime.callFunctionOn", { objectId, returnByValue: true, silent: true, functionDeclaration: INSPECTION_BOX });
    const box = record(result.result).value;
    if (!Array.isArray(box) || box.length !== 6 || !box.every(n => typeof n === "number" && Number.isFinite(n))) throw new CaptureError("canceled");
    return { visual: box.slice(0, 4).map(n => Math.round(n * 4)).join(","), width: box[4] as number, height: box[5] as number };
  } finally { await release(c, group); }
}

// Los cuatro primeros números describen el hit pintado, incluida su transformación. La etiqueta usa la caja
// CSS de layout: la anchura calculada de content-box necesita bordes y padding; la de border-box ya los incluye.
export const INSPECTION_BOX = `function () {
  const r = Element.prototype.getBoundingClientRect.call(this);
  const style = getComputedStyle(this);
  const edge = k => Number.parseFloat(style[k]) || 0;
  const dimension = (key, first, last, fallback) => {
    const value = style[key];
    if (typeof value === 'string' && /^[\\d.]+px$/.test(value)) {
      return edge(key) + (style.boxSizing === 'border-box' ? 0 :
        edge('padding' + first) + edge('padding' + last) + edge('border' + first + 'Width') + edge('border' + last + 'Width'));
    }
    return Number.isFinite(fallback) ? fallback : r[key];
  };
  return [r.x,r.y,r.width,r.height,
    dimension('width','Left','Right',this.offsetWidth), dimension('height','Top','Bottom',this.offsetHeight)];
}`;
