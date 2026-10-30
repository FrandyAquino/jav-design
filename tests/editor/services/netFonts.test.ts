import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { addFonts, chunkFontInputs, connect, removeFonts } from "../../../src/editor/services/net.ts";

/** WebSocket falso: guarda lo enviado y deja inyectar mensajes del servidor. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const g = globalThis as Record<string, unknown>;
const saved = { WebSocket: g.WebSocket, location: g.location };
let dispose: () => void;
const doc = { version: 2, name: "P", variables: {}, pages: [{ id: "p1", name: "Página 1", children: [] }] } as unknown as JavDocument;
const ws = () => FakeSocket.last!;
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  g.WebSocket = FakeSocket;
  g.location = { protocol: "http:", host: "localhost:5173" };
  dispose = connect();
  ws().onopen?.();
  ws().receive({ type: "doc", id: "d1", page: "p1", doc, documents: [] });
  ws().sent.length = 0;
});

afterEach(() => {
  dispose();
  Object.assign(g, saved);
});

const input = (family: string, chars: number) => ({ family, weight: 400, style: "normal" as const, file: `${family}.woff2`, data: "A".repeat(chars) });

test("chunkFontInputs parte por tamaño de base64 y por número de archivos", () => {
  const inputs = [input("a", 6), input("b", 6), input("c", 6), input("d", 20)];
  assert.deepEqual(chunkFontInputs(inputs, 12, 16).map((c) => c.map((i) => i.family)), [["a", "b"], ["c"], ["d"]]);
  assert.deepEqual(chunkFontInputs(inputs, 1000, 3).map((c) => c.length), [3, 1]);
  assert.deepEqual(chunkFontInputs([]), []);
});

test("addFonts manda un mensaje fonts con ref y resuelve con su fonts:result", async () => {
  const p = addFonts([input("Acme", 8)]);
  await tick();
  const msg = ws().sent[0];
  assert.equal(msg.type, "fonts");
  assert.equal(typeof msg.ref, "string");
  assert.equal((msg.add as unknown[]).length, 1);
  ws().receive({ type: "fonts:result", ref: "otro", ok: true, ids: ["f-000000000000"], warnings: [] });
  ws().receive({ type: "fonts:result", ref: msg.ref, ok: true, ids: ["f-0123456789ab"], warnings: ["aviso"] });
  assert.deepEqual(await p, { ids: ["f-0123456789ab"], warnings: ["aviso"] });
});

test("addFonts envía los trozos uno detrás de otro y para en el primero que falla", async () => {
  const big = 10 * 1024 * 1024;
  const p = addFonts([input("A", big), input("B", big), input("C", big)]);
  await tick();
  assert.equal(ws().sent.length, 1, "el segundo trozo espera a la respuesta del primero");
  ws().receive({ type: "fonts:result", ref: ws().sent[0].ref, ok: true, ids: ["f-aaaaaaaaaaaa"], warnings: [] });
  await tick();
  assert.equal(ws().sent.length, 2);
  ws().receive({ type: "fonts:result", ref: ws().sent[1].ref, ok: false, error: "La fuente pesa más de 4 MB." });
  await assert.rejects(p, /pesa más de 4 MB/);
  assert.equal(ws().sent.length, 2);
});

test("removeFonts devuelve los avisos del servidor y se rechaza si se cae la conexión", async () => {
  const p = removeFonts(["f-0123456789ab"]);
  const msg = ws().sent[0];
  assert.deepEqual(msg.remove, ["f-0123456789ab"]);
  ws().receive({ type: "fonts:result", ref: msg.ref, ok: true, ids: [], warnings: ["2 textos usan «Acme»: se verán con la fuente de reserva."] });
  assert.match((await p).warnings[0], /2 textos usan/);

  const q = removeFonts(["f-0123456789ab"]);
  ws().onclose?.();
  await assert.rejects(q, /conexión/);
});
