/**
 * U11 · requisitos de aceptación del frame en Chrome con servidor, documentos y estado privado temporales.
 * node --import tsx scripts/check-requirements-flow.ts (requiere el editor en dist/). Sin proveedores: el cliente
 * externo es el cliente MCP del perfil local (sin modelo). Recorre: añadir y enlazar requisitos por teclado,
 * proyección en el contexto, comprobación humana, edición por op de agente → histórico, capa borrada → huérfano.
 * Capturas claro/oscuro, ancho/estrecho en .factory/requirements-flow/.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createMcpClient, mcpProfile } from "../src/server/mcpInstance.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";
import { fixture } from "./design-handoff/fixture.ts";
import { assertSafePorts } from "./safePorts.ts";

const ports = { jav: 4956, chrome: 4957 };
assertSafePorts(ports);
const out = join(ROOT, ".factory/requirements-flow");
await mkdir(out, { recursive: true });
const checks: { name: string; ok: boolean }[] = [];
const shots: string[] = [];
let session: Session | undefined;

const js = <T = unknown>(s: Session, expr: string) => s.page.evaluate<T>(expr);
async function click(s: Session, selector: string) {
  const point = await until(() => s.page.evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return null; el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`), 10_000);
  for (const type of ["mousePressed", "mouseReleased"])
    await s.page.send("Input.dispatchMouseEvent", { ...point, type, button: "left", clickCount: 1 });
}
async function type(s: Session, text: string) {
  await s.page.send("Input.insertText", { text });
}
async function enter(s: Session) {
  for (const t of ["keyDown", "keyUp"])
    await s.page.send("Input.dispatchKeyEvent", { type: t, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(t === "keyDown" ? { text: "\r" } : {}) });
}
const attr = (s: Session, id: string, name: string) => js<string | null>(s, `document.querySelector('[data-jav-requirement="${id}"]')?.dataset.${name} ?? null`);
async function expect(name: string, probe: () => Promise<boolean>) {
  const ok = await until(async () => (await probe()) || null, 10_000).then(() => true, () => false);
  checks.push({ name, ok });
  assert.ok(ok, name);
}
async function shot(s: Session, name: string) {
  await new Promise((r) => setTimeout(r, 300));
  await js(s, `document.querySelector('[data-jav-requirements]')?.scrollIntoView({ block: "center" })`);
  const { data } = await s.page.send("Page.captureScreenshot", { format: "png" });
  const file = join(out, `${name}.png`);
  await writeFile(file, Buffer.from(data, "base64"));
  shots.push(file);
}
const viewport = (s: Session, width: number) => s.page.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });

try {
  session = await startSession({ docs: { handoff: fixture() }, port: ports.jav, width: 1600, height: 1000 });
  const s = session;
  await s.open();
  await click(s, '[data-page-id="screens"]');
  await click(s, '[data-layer-id="card"]');
  await js(s, `[...document.querySelectorAll('[role="tab"]')].find(t => t.textContent.trim() === 'Dev')?.click()`);
  await click(s, "[data-jav-handoff-pick]");
  await expect("estado vacío visible", () => js<boolean>(s, `/Sin requisitos/.test(document.querySelector('[data-jav-requirements]')?.innerText ?? '')`));
  await shot(s, "1-vacio-oscuro-ancho");

  // Añadir dos requisitos (el segundo enlazado a una capa) y guardar con Intro.
  await click(s, '[data-jav-requirements="view"] button');
  await js(s, `document.querySelector('[aria-label="Requisito 1"]').focus()`);
  await type(s, "El título se lee completo sin cortar");
  await click(s, '[data-jav-requirements="edit"] > button.jav-btn');
  await js(s, `document.querySelector('[aria-label="Requisito 2"]').focus()`);
  await type(s, "El botón Guardar usa el componente del proyecto");
  await js(s, `(() => { const sel = document.querySelectorAll('[data-jav-requirements="edit"] select')[1]; sel.value = 'save'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await shot(s, "2-edicion-oscuro-ancho");
  await js(s, `document.querySelector('[aria-label="Requisito 2"]').focus()`);
  await enter(s);
  await expect("requisitos guardados por op normal", async () => (await attr(s, "r2", "link")) === "linked");

  // Cliente externo administrado (sin modelo): recibe los requisitos y no puede comprobar.
  const reader = createMcpClient(mcpProfile(join(s.docsDir, "../private")));
  const ctx = (await reader.call("getDesignContext", { id: "card", capture: false, format: "structure" })) as { requirements?: { id: string; link: string }[] };
  checks.push({ name: "requisitos viajan con el contexto", ok: ctx.requirements?.length === 2 && ctx.requirements[1]!.link === "linked" });
  checks.push({ name: "el contexto no trae aceptación", ok: !/checks|accepted|requirementsKey/.test(JSON.stringify(ctx)) });
  await assert.rejects(reader.call("handoffRequirement", { id: "card", requirementId: "r1" }));
  checks.push({ name: "llamante administrado no puede comprobar", ok: true });

  // Comprobación humana por teclado.
  await expect("botón de comprobar disponible", () => js<boolean>(s, `!!document.querySelector('[data-jav-requirement="r1"] button:not([disabled])[aria-label^="Marcar"]')`));
  await js(s, `document.querySelector('[data-jav-requirement="r1"] button[aria-label^="Marcar"]').focus()`);
  await enter(s);
  await expect("comprobación humana vigente", async () => (await attr(s, "r1", "evidence")) === "current");
  checks.push({ name: "r2 sigue sin comprobar", ok: (await attr(s, "r2", "evidence")) === "none" });
  await shot(s, "3-comprobado-oscuro-ancho");
  await click(s, "[data-jav-theme-toggle]");
  await shot(s, "4-comprobado-claro-ancho");
  await viewport(s, 900);
  await shot(s, "5-comprobado-claro-estrecho");

  // Un agente edita el texto con una op normal: la comprobación pasa a histórica.
  await s.rpc("batch", { ops: [{ op: "update", id: "card", props: { devRequirements: [{ id: "r1", text: "El título se lee completo" }, { id: "r2", text: "El botón Guardar usa el componente del proyecto", layer: "save" }] } }] });
  await expect("editar deja la comprobación histórica", async () => (await attr(s, "r1", "evidence")) === "historical");
  // Borrar la capa enlazada: requisito huérfano visible.
  await s.rpc("batch", { ops: [{ op: "delete", id: "save" }] });
  await expect("capa borrada deja el requisito huérfano", async () => (await attr(s, "r2", "link")) === "orphaned");
  await shot(s, "6-historico-huerfano-claro-estrecho");
  await click(s, "[data-jav-theme-toggle]");
  await shot(s, "7-historico-huerfano-oscuro-estrecho");
  await s.rpc("undo", {});
  await expect("deshacer recupera el enlace", async () => (await attr(s, "r2", "link")) === "linked");
  checks.push({ name: "deshacer no recupera la vigencia", ok: (await attr(s, "r1", "evidence")) === "historical" });
  await viewport(s, 1600);

  // Retirar una comprobación hecha por error (teclado), con estado ocupado y vuelta a comprobar.
  const action = (id: string) => js<string | null>(s, `document.querySelector('[data-jav-requirement="${id}"] [data-jav-requirement-action]')?.dataset.javRequirementAction ?? null`);
  const press = async (id: string) => {
    await expect(`acción de ${id} habilitada`, () => js<boolean>(s, `document.querySelector('[data-jav-requirement="${id}"] [data-jav-requirement-action]')?.disabled === false`));
    await js(s, `document.querySelector('[data-jav-requirement="${id}"] [data-jav-requirement-action]').focus()`);
    await enter(s);
  };
  await expect("r1 se puede volver a comprobar", async () => (await action("r1")) === "check");
  await press("r1");
  await expect("comprobado de nuevo", async () => (await attr(s, "r1", "evidence")) === "current" && (await action("r1")) === "withdraw");
  await shot(s, "8-retirar-disponible-oscuro-ancho");
  await press("r1");
  await expect("retirada humana: deja de ser vigente", async () => (await attr(s, "r1", "evidence")) !== "current" && (await action("r1")) === "check");
  await shot(s, "9-retirada-oscuro-ancho");

  // Recarga fallida tras una edición que no toca los requisitos: la evidencia no vuelve a mostrarse vigente.
  await press("r1");
  await expect("vigente antes de la edición", async () => (await attr(s, "r1", "evidence")) === "current");
  await js(s, `(() => { const send = WebSocket.prototype.send; window.__u11send = send; WebSocket.prototype.send = function (data) {
    if (typeof data === "string" && data.includes('"handoff:status"')) data = data.replace(/"docId":"[^"]*"/, '"docId":"no-existe"');
    return send.call(this, data); }; })()`);
  await s.rpc("batch", { ops: [{ op: "update", id: "title", props: { name: "Título editado" } }] });
  await expect("edición sin cambiar requisitos invalida al instante", async () => (await attr(s, "r1", "evidence")) !== "current");
  await expect("la recarga falla con error visible", () => js<boolean>(s, `!!document.querySelector('[data-jav-handoff-flow] [role=alert]')`));
  await new Promise((r) => setTimeout(r, 800));
  checks.push({ name: "tras el fallo sigue sin vigencia", ok: (await attr(s, "r1", "evidence")) !== "current" });
  checks.push({ name: "tras el fallo no se puede comprobar ni retirar", ok: await js<boolean>(s, `document.querySelector('[data-jav-requirement="r1"] [data-jav-requirement-action]')?.disabled === true`) });
  await shot(s, "10-recarga-fallida-oscuro-ancho");
  await js(s, `(() => { WebSocket.prototype.send = window.__u11send; })()`);
  await click(s, '[data-jav-handoff-flow] [role=alert] button');
  await expect("recarga correcta: histórica según el servidor", async () => (await attr(s, "r1", "evidence")) === "historical");

  checks.push({ name: "sin errores de JavaScript", ok: s.page.errors.length === 0 });
  await writeFile(join(out, "report.json"), JSON.stringify({ checks, shots, errors: s.page.errors }, null, 2) + "\n");
  for (const c of checks) console.log(c.ok ? "✔" : "✖", c.name);
  if (checks.some((c) => !c.ok)) process.exitCode = 1;
} catch (error) {
  console.error(error);
  for (const c of checks) console.log(c.ok ? "✔" : "✖", c.name);
  process.exitCode = 1;
} finally {
  await session?.close();
}
