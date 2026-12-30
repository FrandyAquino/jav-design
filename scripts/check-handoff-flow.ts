/**
 * U3 · recorrido guiado «Entregar al proyecto» en Chrome con servidor, documentos y estado privado temporales.
 * node --import tsx scripts/check-handoff-flow.ts (requiere el editor en dist/). Sin proveedores ni repositorio:
 * la utilidad local se simula con el cliente firmado de la CLI y un recibo de fixture (cifras sintéticas, no una
 * medición real del proyecto). Capturas en .factory/handoff-flow/.
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createMcpClient, mcpProfile } from "../src/server/mcpInstance.ts";
import { ROOT, startSession, until, type Session } from "./benchmark/harness.ts";
import { fixture } from "./design-handoff/fixture.ts";
import { assertSafePorts } from "./safePorts.ts";

const RUN = "44444444-4444-4444-8444-444444444444";
type Served = { width: number; height: number; scale: number; regions: { name: string }[] };
// Cifras de fixture coherentes con la cobertura que el servidor sirvió (misma cuenta que `compareDesign`).
const coveredPixels = (r: Served) => Math.round(r.width * r.scale) * Math.round(r.height * r.scale);
const ports = { jav: 4950, chrome: 4951 };
assertSafePorts(ports);
const out = join(ROOT, ".factory/handoff-flow");
await mkdir(out, { recursive: true });
const checks: { name: string; ok: boolean }[] = [];
const shots: string[] = [];
let session: Session | undefined;

const js = (s: Session, expr: string) => s.page.evaluate(expr);
async function click(s: Session, selector: string) {
  const point = await until(() => s.page.evaluate<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null; el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`), 10_000);
  for (const type of ["mousePressed", "mouseReleased"])
    await s.page.send("Input.dispatchMouseEvent", { ...point, type, button: "left", clickCount: 1 });
}
async function key(s: Session, key: string, code: string, keyCode: number) {
  for (const type of ["keyDown", "keyUp"])
    await s.page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, ...(type === "keyDown" && key === "Enter" ? { text: "\r" } : {}) });
}
const flowText = (s: Session) => s.page.evaluate<string>(`document.querySelector('[data-jav-handoff-flow]')?.innerText ?? ''`);
const tone = (s: Session, step: string) => s.page.evaluate<string | null>(`document.querySelector('[data-jav-handoff-step="${step}"]')?.dataset.tone ?? null`);
async function expectTone(s: Session, step: string, value: string, name: string) {
  const ok = await until(async () => (await tone(s, step)) === value || null, 10_000).then(() => true, () => false);
  checks.push({ name, ok });
  assert.ok(ok, `${name}: ${await tone(s, step)}`);
}
async function shot(s: Session, name: string) {
  await new Promise((r) => setTimeout(r, 250));
  const { data } = await s.page.send("Page.captureScreenshot", { format: "png" });
  const file = join(out, `${name}.png`);
  await writeFile(file, Buffer.from(data, "base64"));
  shots.push(file);
}
async function viewport(s: Session, width: number) {
  await s.page.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
}

try {
  session = await startSession({ docs: { handoff: fixture() }, port: ports.jav, width: 1600, height: 1000 });
  const s = session;
  await s.open();
  await click(s, '[data-page-id="screens"]');
  await click(s, '[data-layer-id="card"]');
  await js(s, `(() => { const tabs = () => [...document.querySelectorAll('[role="tab"]')]; tabs().find(t => t.textContent.trim() === 'Código')?.click(); return new Promise(r => requestAnimationFrame(() => { tabs().find(t => t.textContent.trim() === 'Dev')?.click(); r(!!document.getElementById('inspector-tab-dev')); })); })()`);
  await click(s, "[data-jav-handoff-pick]");
  await until(() => s.page.evaluate<boolean>(`!!document.querySelector('[data-jav-handoff-flow] ol')`), 15_000);
  await expectTone(s, "implementation", "waiting", "sin contexto: espera implementación, sin éxito genérico");
  checks.push({ name: "texto de espera visible", ok: /Esperando implementación externa/.test(await flowText(s)) });
  await shot(s, "1-pendiente-oscuro-ancho");

  const reader = createMcpClient(mcpProfile(join(s.docsDir, "../private")));
  const context = await reader.call("getDesignContext", { id: "card", capture: false }) as { contextId: string; revision: string };
  await expectTone(s, "context", "done", "contexto capturado");
  await expectTone(s, "visual", "waiting", "contexto no implica comparación");
  await shot(s, "2-contexto-oscuro-ancho");

  const reference = reader.call("getDesignContext", { contextId: context.contextId, reference: true, viewportWidth: 384, run: RUN }) as Promise<{ image: string; reference: Served }>;
  await click(s, "[data-handoff-allow]");
  const ref = await reference;
  const refSha = createHash("sha256").update(Buffer.from(ref.image, "base64")).digest("hex");
  const failed = ref.reference.regions.slice(0, 2).map((r) => r.name);
  await assert.rejects(reader.call("getDesignContext", { contextId: context.contextId, run: RUN, receipt: { status: "match", viewportWidth: 384, referenceSha256: "0".repeat(64) } }), /referencia autorizada/);
  checks.push({ name: "recibo sin referencia servida rechazado", ok: true });
  const fixtureReceipt = { status: "different", viewportWidth: 384, referenceSha256: refSha, actualSha256: "a".repeat(64), score: 96.2, pixels: coveredPixels(ref.reference), different: 3327, regions: { checked: ref.reference.regions.length, failed: failed.length }, failedRegions: failed, overflowed: false, clipped: false, referenceSize: { width: ref.reference.width, height: ref.reference.height }, actualSize: { width: ref.reference.width, height: ref.reference.height } };
  // Cobertura parcial: menos regiones o menos píxeles que la referencia servida se rechaza.
  await assert.rejects(reader.call("getDesignContext", { contextId: context.contextId, run: RUN, receipt: { ...fixtureReceipt, status: "match", score: 100, different: 0, regions: { checked: Math.max(0, ref.reference.regions.length - 1), failed: 0 }, failedRegions: undefined } }), /regiones/);
  checks.push({ name: "cobertura parcial rechazada", ok: true });
  await reader.call("getDesignContext", { contextId: context.contextId, run: RUN, receipt: fixtureReceipt });
  await expectTone(s, "visual", "warning", "comparación con diferencias");
  await expectTone(s, "behavior", "unchecked", "comportamiento sin comprobar");
  const accept = '[data-jav-handoff-flow] .jav-btn-primary';
  checks.push({ name: "aceptar exige revisar diferencias", ok: await s.page.evaluate<boolean>(`document.querySelector('${accept}')?.disabled === true`) });
  await shot(s, "3-diferencias-oscuro-ancho");

  // Teclado: marcar la revisión con Espacio y aceptar con Intro.
  await js(s, `document.querySelector('[data-jav-handoff-flow] input[type=checkbox]').focus()`);
  await key(s, " ", "Space", 32);
  await js(s, `document.querySelector('${accept}').focus()`);
  await key(s, "Enter", "Enter", 13);
  await expectTone(s, "acceptance", "done", "aceptación humana por teclado");
  await click(s, '[data-jav-theme-toggle]');
  await shot(s, "4-aceptada-claro-ancho");
  await viewport(s, 900);
  await shot(s, "5-aceptada-claro-estrecho");

  // Un cambio posterior vuelve histórico el recibo y la aceptación.
  await s.rpc("batch", { ops: [{ op: "update", id: "card", props: { name: "Tarjeta renombrada" } }] });
  await expectTone(s, "visual", "historical", "renombrar deja la comparación histórica");
  await expectTone(s, "acceptance", "waiting", "la aceptación anterior no sigue vigente");
  await shot(s, "6-historico-claro-estrecho");
  await s.rpc("undo", {});
  await expectTone(s, "visual", "historical", "deshacer no recupera la vigencia");
  await click(s, '[data-jav-theme-toggle]');

  // Error explícito: recibo nuevo, edición y aceptación antes de que el panel se actualice.
  const again = await reader.call("getDesignContext", { id: "card", capture: false }) as { contextId: string };
  const ref2 = reader.call("getDesignContext", { contextId: again.contextId, reference: true, viewportWidth: 384, run: RUN }) as Promise<{ image: string; reference: Served }>;
  await click(s, "[data-handoff-allow]");
  const served2 = await ref2;
  const sha2 = createHash("sha256").update(Buffer.from(served2.image, "base64")).digest("hex");
  await reader.call("getDesignContext", { contextId: again.contextId, run: RUN, receipt: { status: "match", viewportWidth: 384, referenceSha256: sha2, actualSha256: "b".repeat(64), score: 100, pixels: coveredPixels(served2.reference), different: 0, regions: { checked: served2.reference.regions.length, failed: 0 }, overflowed: false, clipped: false, referenceSize: { width: served2.reference.width, height: served2.reference.height }, actualSize: { width: served2.reference.width, height: served2.reference.height } } });
  await expectTone(s, "visual", "done", "comparación vigente coincide");
  await s.page.evaluate(`(() => { window.__u3 = document.querySelector('${accept}'); })()`);
  await s.rpc("batch", { ops: [{ op: "update", id: "card", props: { name: "Otra vez" } }] });
  await js(s, `window.__u3?.click()`);
  const alert = await until(() => s.page.evaluate<string | null>(`document.querySelector('[data-jav-handoff-flow] [role=alert]')?.textContent || null`), 10_000).catch(() => null);
  checks.push({ name: "aceptar tras un cambio muestra error explícito", ok: !!alert && /cambió/.test(alert) });
  await shot(s, "7-error-oscuro-estrecho");
  await viewport(s, 1600);

  checks.push({ name: "sin errores de JavaScript", ok: s.page.errors.length === 0 });
  const failedChecks = checks.filter((c) => !c.ok);
  await writeFile(join(out, "report.json"), JSON.stringify({ checks, shots, errors: s.page.errors, fixture: "recibos sintéticos de prueba" }, null, 2) + "\n");
  for (const c of checks) console.log(c.ok ? "✔" : "✖", c.name);
  if (failedChecks.length) process.exitCode = 1;
} catch (error) {
  console.error(error);
  for (const c of checks) console.log(c.ok ? "✔" : "✖", c.name);
  process.exitCode = 1;
} finally {
  await session?.close();
}
