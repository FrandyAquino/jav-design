import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { menuTemplate, type MenuActions } from "../../desktop/menu.ts";

describe("menú de escritorio · Capturar web (spec 066 · F2-T12)", () => {
  const noop = () => {};
  const base: MenuActions = { newDocument: noop, open: noop, importWeb: noop, revealDocuments: noop, exportReact: noop, exportHtml: noop, undo: noop, redo: noop, closeTab: noop };
  const fileItems = (t: ReturnType<typeof menuTemplate>) => {
    const file = t.find((m) => m.label === "Archivo");
    return Array.isArray(file?.submenu) ? file.submenu : [];
  };

  it("Archivo › «Capturar web…» va justo tras «Importar web…» y dispara su acción en las tres plataformas", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      let calls = 0;
      const items = fileItems(menuTemplate(platform, false, { ...base, captureWeb: () => void calls++ }));
      const labels = items.map((i) => i.label);
      assert.equal(labels.indexOf("Capturar web…"), labels.indexOf("Importar web…") + 1, platform);
      const entry = items.find((i) => i.label === "Capturar web…");
      assert.equal(entry?.accelerator, undefined, "sin atajo global");
      (entry?.click as (() => void) | undefined)?.();
      assert.equal(calls, 1, platform);
    }
  });

  it("sin acción captureWeb no aparece «Capturar web…» (nunca una entrada muerta)", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const labels = fileItems(menuTemplate(platform, false, base)).map((i) => i.label);
      assert.equal(labels.includes("Capturar web…"), false, platform);
      assert.ok(labels.includes("Importar web…"), platform);
    }
  });

  it("«Importar web…» sigue intacto", () => {
    let imports = 0;
    const entry = fileItems(menuTemplate("darwin", false, { ...base, importWeb: () => void imports++ })).find((i) => i.label === "Importar web…");
    (entry?.click as (() => void) | undefined)?.();
    assert.equal(imports, 1);
  });

  it("⌘W cierra la pestaña y ⇧⌘W la ventana, en las tres plataformas y sin atajos repetidos", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      let calls = 0;
      const items = fileItems(menuTemplate(platform, false, { ...base, closeTab: () => void calls++ }));
      const tab = items.find((i) => i.label === "Cerrar pestaña");
      assert.equal(tab?.accelerator, "CmdOrCtrl+W");
      assert.equal(tab?.role, undefined);
      (tab?.click as (() => void) | undefined)?.();
      assert.equal(calls, 1, platform);
      assert.equal(items.find((i) => i.role === "close")?.accelerator, "Shift+CmdOrCtrl+W");
      const keys = items.flatMap((i) => i.accelerator ?? []);
      assert.equal(new Set(keys).size, keys.length);
    }
  });

  it("main.ts lanza el evento fijo `jav:capture-web` (cadena literal, sin preload ni IPC)", async () => {
    const { readFile } = await import("node:fs/promises");
    const main = await readFile(new URL("../../desktop/main.ts", import.meta.url), "utf8");
    assert.match(main, /captureWeb: \(\) => void win\?\.webContents\.executeJavaScript\('window\.dispatchEvent\(new CustomEvent\("jav:capture-web"\)\)'\)/);
  });
});
