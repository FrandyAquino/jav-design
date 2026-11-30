import assert from "node:assert/strict";
import { test } from "node:test";
import { convertPenPaste, pastedPenHtml, PEN_PASTE } from "../../../src/editor/state/importPen.ts";
import { pasteErrorMessage, pasteToast } from "../../../src/editor/state/importFig.ts";

const html = `<span data-pen-node-clipboard="${Buffer.from(JSON.stringify({ remoteData: { nodes: [{ type: "rectangle", width: 10, height: 10, fill: "#ff0000" }] } })).toString("base64")}">Node ID: a</span>`;
const clip = (map: Record<string, string>) => ({ getData: (t: string) => map[t] ?? "" });

test("pegar de Pen: reconoce el HTML de Pen y nada más", () => {
  assert.equal(pastedPenHtml(clip({ "text/html": html })), html);
  assert.equal(pastedPenHtml(clip({ "text/html": "<b>hola</b>", "text/plain": "hola" })), null);
  assert.equal(pastedPenHtml(clip({})), null);
});

test("pegar de Pen: convierte en el punto pedido y los textos nombran a Pen", async () => {
  const { node } = await convertPenPaste(html, { x: 5, y: 7 });
  assert.deepEqual([node.type, node.x, node.y, node.fill], ["rect", 5, 7, "#ff0000"]);
  await assert.rejects(convertPenPaste("<p></p>", { x: 0, y: 0 }));
  assert.match(pasteErrorMessage("x", PEN_PASTE.app), /^No se pudo pegar desde Pen: x$/);
  assert.match(pasteToast(["a"], PEN_PASTE.announce)!.message, /^Pegado desde Pen · /);
});
