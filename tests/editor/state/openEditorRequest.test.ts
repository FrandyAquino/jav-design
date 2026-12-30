import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { acceptOpenEditor } from "../../../src/editor/state/openEditorRequest.ts";

test("orden de eventos: una apertura nativa pedida antes de volver a Inicio no deshace esa navegación", () => {
  const pedido = 1_000;
  const clicInicio = 1_500;
  // Pedida antes del clic y entregada después: pierde.
  assert.equal(acceptOpenEditor({ docId: "primero", requestedAt: pedido }, clicInicio), null);
  // Empate en el mismo milisegundo: gana la navegación de la persona.
  assert.equal(acceptOpenEditor({ docId: "primero", requestedAt: clicInicio }, clicInicio), null);
  // Pedida después de la última vuelta a Inicio (p. ej. otro doble clic): abre el editor.
  assert.equal(acceptOpenEditor({ docId: "segundo", requestedAt: 2_000 }, clicInicio), "segundo");
  // Sin volver nunca a Inicio, cualquier apertura nativa vale.
  assert.equal(acceptOpenEditor({ docId: "primero", requestedAt: pedido }, 0), "primero");
  // Sin `requestedAt` (Nuevo documento, en el mismo gesto) siempre vale.
  assert.equal(acceptOpenEditor({ docId: "nuevo" }, clicInicio), "nuevo");
});

test("ids y marcas no válidos", () => {
  assert.equal(acceptOpenEditor({ docId: "../x" }, 0), null);
  assert.equal(acceptOpenEditor(null, 0), null);
  assert.equal(acceptOpenEditor({ docId: "a", requestedAt: Number.NaN }, 5), "a");
});

test("desktop/main.ts marca cada apertura nativa con el momento del gesto", async () => {
  const main = await readFile(new URL("../../../desktop/main.ts", import.meta.url), "utf8");
  assert.match(main, /const requestedAt = Date\.now\(\);\n {2}for \(const path of paths\)/);
  assert.match(main, /detail: \{ docId: \$\{JSON\.stringify\(id\)\}, requestedAt: \$\{Number\(requestedAt\)\} \}/);
});
