// La ruta conserva identidades del DOM del marco principal. Las claves que salen al editor caducan con la elección.
import { randomUUID } from "node:crypto";
import { DESKTOP_CAPTURE_LIMITS } from "../../core/editorProtocol.ts";
import { CaptureError } from "./captureSource.ts";
import type { CdpParams } from "./cdp.ts";
import { DESKTOP_MAIN_SESSION, type DesktopConnection } from "./desktopBridge.ts";

export interface InspectionEntry {
  key: string;
  backendNodeId: number;
  tag: string;
}

const record = (value: unknown): CdpParams => value && typeof value === "object" ? value as CdpParams : {};
const call = (c: DesktopConnection, method: string, params: CdpParams) => c.cdp.send(method, params, DESKTOP_MAIN_SESSION);
const tagPattern = new RegExp(`^[a-z][a-z0-9-]{0,${DESKTOP_CAPTURE_LIMITS.tagChars - 1}}$`);
const connected = "Object.getOwnPropertyDescriptor(Node.prototype,'isConnected').get.call(this) && Object.getOwnPropertyDescriptor(Node.prototype,'ownerDocument').get.call(this) === document";
const pathFn = `function () {
  if (!(${connected})) return [];
  const up = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement').get;
  const path = [];
  for (let n = this; n && n !== document.documentElement && path.length < ${DESKTOP_CAPTURE_LIMITS.pathDepth}; n = up.call(n)) path.push(n);
  return path.reverse();
}`;

/** elementFromPoint recibe las coordenadas del viewport incluso con scroll anidado. Un iframe devuelve su host. */
export async function hitInspectionTarget(c: DesktopConnection, contextId: number, x: number, y: number, group: string): Promise<number | null> {
  const fn = `function (x, y) {
    const el = Document.prototype.elementFromPoint.call(document, x, y);
    if (!el) return null;
    return Element.prototype.closest.call(el, 'button,a[href],input,select,textarea,[role="button"],[role="link"]') || el;
  }`;
  try {
    const promoted = await call(c, "Runtime.callFunctionOn", { executionContextId: contextId, functionDeclaration: fn, arguments: [{ value: x }, { value: y }], objectGroup: group, silent: true });
    const objectId = record(promoted.result).objectId;
    if (typeof objectId !== "string" || promoted.exceptionDetails) return null;
    return (await describe(c, objectId)).backendNodeId;
  } finally {
    await release(c, group);
  }
}

async function describe(c: DesktopConnection, objectId: string) {
  const node = record((await call(c, "DOM.describeNode", { objectId })).node);
  const id = node.backendNodeId;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw new CaptureError("convert");
  return { backendNodeId: id, tag: typeof node.localName === "string" && tagPattern.test(node.localName) ? node.localName : "elemento" };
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
    const path = await call(c, "Runtime.callFunctionOn", { objectId, functionDeclaration: pathFn, objectGroup: group, silent: true });
    const arrayId = record(path.result).objectId;
    if (typeof arrayId !== "string" || path.exceptionDetails) throw new CaptureError("canceled");
    const props = (await call(c, "Runtime.getProperties", { objectId: arrayId, ownProperties: true })).result;
    if (!Array.isArray(props)) throw new CaptureError("canceled");
    const elements = props.map(record).filter(p => typeof p.name === "string" && /^\d+$/.test(p.name)).sort((a,b) => Number(a.name) - Number(b.name));
    if (!elements.length || elements.length > DESKTOP_CAPTURE_LIMITS.pathDepth) throw new CaptureError("canceled");
    const entries = await Promise.all(elements.map(async p => {
      const id = record(p.value).objectId;
      if (typeof id !== "string") throw new CaptureError("canceled");
      return { key: randomUUID(), ...await describe(c, id) };
    }));
    if (entries.at(-1)?.backendNodeId !== backendNodeId) throw new CaptureError("canceled");
    return entries;
  } finally {
    await release(c, group);
  }
}
