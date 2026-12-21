/** QA de carga diferida: documentos y Chrome aislados, sin proveedores ni archivos del usuario. */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, until } from "./benchmark/harness.ts";

const doc = blankDocument("Carga diferida");
doc.pages[0]!.children = [{ id: "loading-fixture", type: "rect", width: 100, height: 100 }];
const session = await startSession({ docs: { loading: doc }, distDir: process.env.JAV_DIST_DIR });
try {
  const { page } = session;
  await session.open('localStorage.setItem("jav.leftTab", "layers")');
  const key = async (key: string, code: string, windowsVirtualKeyCode: number) => {
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode });
  };
  const dialog = '[role="dialog"][data-jav-new-document-dialog]';
  const loadingFocused = () => page.evaluate<boolean>(`document.querySelector('${dialog} [role=status]')?.textContent === "Cargando plantillas…" && document.querySelector('${dialog}').contains(document.activeElement)`);
  const openNew = () => page.evaluate('window.dispatchEvent(new CustomEvent("jav:new-document"))');
  // Detener la descarga real expone la ventana de carga incluso en una máquina rápida.
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*NewDocumentForm*", requestStage: "Request" }] });
  await openNew();
  await until(loadingFocused, 5000);
  await key("r", "KeyR", 82);
  assert.equal(await page.evaluate('document.querySelector(\'button[aria-label="Selección"]\').getAttribute("aria-description")'), "Herramienta activa: Seleccionar");
  await key("Tab", "Tab", 9);
  assert.ok(await loadingFocused());
  await key("Escape", "Escape", 27);
  await until(() => page.evaluate(`!document.querySelector('${dialog}')`), 5000);
  await page.send("Fetch.disable");
  await openNew();
  await until(() => page.evaluate(`document.activeElement?.getAttribute("aria-label") === "Nombre del documento"`), 10000);
  assert.equal(await page.evaluate(`document.querySelectorAll('${dialog} input[type="radio"]').length`), 4);
  await page.evaluate(`document.querySelector('${dialog} input[type="radio"][name="template"]').closest('form').querySelectorAll('input[type="radio"]')[2].click()`);
  assert.ok(await page.evaluate<boolean>(`!!document.querySelector('${dialog} input[value=arc]:checked') && !document.querySelector('${dialog} select')`));
  await key("Escape", "Escape", 27);
  await page.evaluate('document.getElementById("left-tab-libraries").click()');
  await until(() => page.evaluate('!!document.querySelector(\'input[aria-label="Buscar en librerías"]\')'), 10000);
  assert.deepEqual(page.errors, []);
  const result = { ok: true, blockedChunkFocus: true, canvasShortcutSuppressed: true, escapeAndReopen: true, formAutofocus: true, templates: 4, unifiedArc: true, libraries: true, errors: page.errors };
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} finally {
  await session.close();
}
