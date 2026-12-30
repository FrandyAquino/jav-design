import type { S8Ctx, S8Page, S8State } from "./sprint8Present.ts";

/**
 * U1 · Exportar › Paquete React: revisión previa por teclado, límites (prototipo, código, recurso remoto, fuentes),
 * documento cambiado tras revisar, error del servidor y descarga por `fetch` + `blob:`. Claro/oscuro, ancho y
 * estrecho (viewport de 760 px).
 */

const FIXTURE: Record<string, unknown>[] = [
  {
    id: "u1-screen", type: "frame", name: "Reserva confirmada", x: -900, y: 0, width: 360, height: 240, layout: "vertical", gap: 12, padding: 24, fill: "#ffffff",
    children: [
      { id: "u1-title", type: "text", name: "Título", text: "Reserva confirmada", fontSize: 20, fontFamily: "Roboto" },
      { id: "u1-photo", type: "image", name: "Foto remota", src: "https://example.com/privado/foto.png?token=SECRETO-U1", width: 80, height: 40 },
      { id: "u1-cta", type: "frame", name: "Continuar", width: 120, height: 36, fill: "#4f46e5", prototype: [{ trigger: "click", action: "navigate", targetId: "u1-next" }],
        children: [{ id: "u1-cta-label", type: "text", text: "Continuar", fill: "#ffffff" }] },
    ],
  },
  { id: "u1-next", type: "frame", name: "Siguiente", x: -400, y: 0, width: 360, height: 240, fill: "#f4f4f5", children: [] },
];

const DIALOG = `document.querySelector('[data-jav-react-package]')`;

async function setTheme(p: S8Page, theme: "light" | "dark") {
  await p.eval(`document.body.dataset.javTheme = ${JSON.stringify(theme)}`);
  await p.wait(300);
}

async function waitFor(p: S8Page, js: string, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await p.eval<boolean>(js)) return true;
    await p.wait(200);
  }
  return false;
}

async function prepare(ctx: S8Ctx, p: S8Page) {
  for (let i = 0; i < 3; i++) await p.key("Escape", "Escape", 27);
  const { id } = await ctx.rpc<{ id: string }>("createDocument", { name: "shot-u1-paquete", template: "blank" });
  await ctx.rpc("batch", { docId: id, ops: FIXTURE.map((node) => ({ op: "insert", node })) });
  for (let attempt = 0; attempt < 2; attempt++) {
    await p.reload();
    if (await waitFor(p, `!!document.querySelector('[data-jav-world] [data-jav-id="u1-screen"]')`)) break;
  }
  await p.wait(400);
  // Selección por el árbol de capas, como la persona.
  await p.eval(`(() => { const t = [...document.querySelectorAll('[role="tab"]')].find((b) => (b.textContent ?? "").trim().startsWith("Capas")); t?.click(); })()`);
  await p.wait(300);
  const ok = await p.eval<boolean>(`(() => { const el = document.querySelector('[data-layer-id="u1-screen"]'); if (!el) return false; el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return true; })()`);
  if (!ok) throw new Error("u1: no apareció la capa u1-screen");
  await p.wait(250);
  return id;
}

/** Abre Exportar y elige «Paquete React» con el teclado (foco + Enter). */
async function openPackage(p: S8Page) {
  await p.clickText("Exportar");
  await p.wait(300);
  const focused = await p.eval<boolean>(`(() => { const b = [...document.querySelectorAll('[role="menuitem"]')].find((x) => (x.textContent ?? "").includes("Paquete React")); if (!b || b.getAttribute("aria-disabled") === "true") return false; b.focus(); return document.activeElement === b; })()`);
  if (!focused) throw new Error("u1: «Paquete React» no está disponible en el menú");
  await enter(p);
  if (!(await waitFor(p, `!!${DIALOG} && ${DIALOG}.textContent.includes("Lo que no se conserva")`))) throw new Error("u1: la revisión previa no llegó");
  await p.wait(250);
}

/** Enter real (con `text`): activa el botón enfocado como lo haría el teclado. */
async function enter(p: S8Page) {
  for (const type of ["keyDown", "keyUp"] as const) await p.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  await p.wait(150);
}

const dialogText = (p: S8Page) => p.eval<string>(`${DIALOG}?.textContent ?? ""`);

export function statesReactPackage(ctx: S8Ctx): Record<string, S8State> {
  const states: Record<string, S8State> = {};
  for (const theme of ["light", "dark"] as const) for (const narrow of [false, true]) {
    const suffix = `${theme}${narrow ? "-narrow" : ""}`;
    states[`u1-package-${suffix}`] = {
      about: `U1: revisión previa del paquete React abierta por teclado, con límites, fuentes y recurso remoto (${suffix})`,
      run: async (p) => {
        await p.viewport(narrow ? 760 : undefined, narrow ? 900 : undefined);
        await prepare(ctx, p);
        await setTheme(p, theme);
        await openPackage(p);
        const text = await dialogText(p);
        const name = `u1-package-${suffix}`;
        ctx.expect(name, text.includes("Enlaces del prototipo"), "avisa de la navegación del prototipo");
        ctx.expect(name, text.includes("Roboto") && text.includes("Inter"), "lista Roboto (Google) e Inter (no incluida)");
        ctx.expect(name, text.includes("u1-photo (remota)"), "lista la imagen remota que falta por capa y categoría");
        ctx.expect(name, !/example\.com|SECRETO|privado/.test(text), "no muestra la dirección ni sus datos");
        ctx.expect(name, text.includes("jav-package.json") || text.includes("archivos"), "resume los archivos");
        const focus = await p.eval<string>(`document.activeElement?.textContent?.trim() ?? ""`);
        ctx.expect(name, focus === "Descargar ZIP", `el foco inicial está en «Descargar ZIP»: «${focus}»`);
        await ctx.shotAs(p, name);
      },
      after: async (p) => { await setTheme(p, "light"); await p.viewport(); },
    };
  }
  states["u1-package-stale"] = {
    about: "U1: el documento cambia tras revisar → aviso y descarga bloqueada; «Revisar de nuevo» la reactiva",
    run: async (p) => {
      const docId = await prepare(ctx, p);
      await openPackage(p);
      await ctx.rpc("batch", { docId, ops: [{ op: "update", id: "u1-title", props: { text: "Reserva cambiada" } }] });
      const stale = await waitFor(p, `${DIALOG}?.textContent.includes("cambió después de revisar")`);
      ctx.expect("u1-package-stale", stale, "aparece el aviso de documento cambiado");
      const blocked = await p.eval<string | null>(`[...${DIALOG}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Descargar ZIP")?.getAttribute("aria-disabled")`);
      ctx.expect("u1-package-stale", blocked === "true", "la descarga queda bloqueada");
      await ctx.shotAs(p, "u1-package-stale-blocked");
      await p.eval(`[...${DIALOG}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Revisar de nuevo")?.click()`);
      const fresh = await waitFor(p, `!${DIALOG}?.textContent.includes("cambió después de revisar") && ${DIALOG}?.textContent.includes("Lo que no se conserva")`);
      ctx.expect("u1-package-stale", fresh, "tras revisar de nuevo vuelve a poder descargarse");
    },
  };
  states["u1-package-error"] = {
    about: "U1: el servidor rechaza la revisión previa → error legible con «Revisar de nuevo»",
    run: async (p) => {
      await prepare(ctx, p);
      await p.eval(`(() => { const orig = window.fetch; window.__u1Fetch = orig; window.fetch = (u, o) => String(u).includes("format=react-package&preflight") ? Promise.resolve(new Response(JSON.stringify({ ok: false, error: "La capa elegida ya no existe. Vuelve a seleccionarla." }), { status: 400, headers: { "content-type": "application/json" } })) : orig(u, o); })()`);
      await p.clickText("Exportar");
      await p.wait(300);
      await p.eval(`[...document.querySelectorAll('[role="menuitem"]')].find((x) => (x.textContent ?? "").includes("Paquete React"))?.click()`);
      const shown = await waitFor(p, `!!${DIALOG}?.querySelector('[role="alert"]')`);
      ctx.expect("u1-package-error", shown, "muestra el error del servidor");
      ctx.expect("u1-package-error", (await dialogText(p)).includes("Revisar de nuevo"), "ofrece revisar de nuevo");
      await ctx.shotAs(p, "u1-package-error");
    },
    after: (p) => p.eval(`(() => { if (window.__u1Fetch) window.fetch = window.__u1Fetch; })()`).then(() => undefined),
  };
  states["u1-package-download"] = {
    about: "U1: Descargar ZIP por fetch + blob: con la revisión revisada; Escape cierra y devuelve el foco",
    run: async (p) => {
      await prepare(ctx, p);
      await p.eval(`(() => { window.__u1Blobs = []; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__u1Blobs.push({ size: b.size, type: b.type }); return orig(b); }; HTMLAnchorElement.prototype.click = function () { window.__u1Anchor = { download: this.download, href: this.href.slice(0, 5) }; }; })()`);
      await openPackage(p);
      await enter(p);
      const done = await waitFor(p, `${DIALOG}?.textContent.includes("Descargado:")`);
      ctx.expect("u1-package-download", done, "la descarga termina");
      const blob = await p.eval<{ size: number; type: string } | null>(`window.__u1Blobs?.[0] ?? null`);
      const anchor = await p.eval<{ download: string; href: string } | null>(`window.__u1Anchor ?? null`);
      ctx.expect("u1-package-download", !!blob && blob.size > 1000 && blob.type === "application/zip", `blob ZIP: ${JSON.stringify(blob)}`);
      ctx.expect("u1-package-download", anchor?.download === "reserva-confirmada-react.zip" && anchor.href === "blob:", `enlace blob: ${JSON.stringify(anchor)}`);
      await ctx.shotAs(p, "u1-package-download-done");
      await p.key("Escape", "Escape", 27);
      const closed = await waitFor(p, `!${DIALOG}`, 3000);
      ctx.expect("u1-package-download", closed, "Escape cierra el diálogo");
      // El menú que lo abrió ya no existe: el destino diseñado es el botón Exportar de la cabecera, exactamente.
      const back = await waitFor(p, `document.activeElement === document.querySelector("[data-jav-export-trigger]")`, 2000);
      ctx.expect("u1-package-download", back, `el foco vuelve al botón Exportar (activo: ${await p.eval<string>(`document.activeElement?.outerHTML.slice(0, 80) ?? ""`)})`);
    },
  };
  return states;
}
