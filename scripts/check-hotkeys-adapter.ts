/**
 * Comprueba el adaptador del registro de atajos (`src/editor/state/appHotkeys.ts`) con TanStack Hotkeys 1.1.0 en un
 * Chrome real y aislado: StrictMode (montar, desmontar, volver a montar sin duplicar oyentes), teclas al escribir en
 * campos, Enter sobre un botón y la repetición de tecla mantenida. No arranca el servidor ni usa documentos.
 *
 *   CHROME_PATH=… npx tsx scripts/check-hotkeys-adapter.ts
 *
 * Sale con 1 si falla una comprobación o hay errores de JavaScript en la página.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { freePort, sleep, until } from "./benchmark/harness.ts";

const ROOT = resolve(import.meta.dirname, "..");
const chromePath = process.env.CHROME_PATH;
if (!chromePath) throw new Error("Falta CHROME_PATH (Chrome o Chrome for Testing)");

const bundle = await build({
  entryPoints: [join(ROOT, "scripts/hotkeys/harness.tsx")], bundle: true, write: false, format: "iife", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"' }, logLevel: "silent",
});
const script = bundle.outputFiles[0]!.text;

const tmp = await mkdtemp(join(tmpdir(), "jav-hotkeys-"));
const port = await freePort();
const chrome: ChildProcess = spawn(chromePath, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmp, "chrome")}`, "--no-first-run",
  "--no-default-browser-check", "--disable-extensions", "about:blank",
], { stdio: "ignore", detached: process.platform !== "win32" });

let failed = false;
try {
  const target = await until(async () => {
    const list = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
    return list.find((t) => t.type === "page");
  }, 30_000, 100);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let seq = 0;
  const waiting = new Map<number, (v: { result?: { result?: { value?: unknown }; exceptionDetails?: unknown }; error?: unknown }) => void>();
  const errors: string[] = [];
  ws.onmessage = (event) => {
    const m = JSON.parse(String(event.data));
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 500));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args?.map((a: { value?: unknown }) => a.value).join(" "));
  };
  const send = async (method: string, params: Record<string, unknown> = {}) => {
    const id = ++seq;
    const r = await new Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown }; error?: unknown }>((ok) => { waiting.set(id, ok); ws.send(JSON.stringify({ id, method, params })); });
    if (r.error) throw new Error(JSON.stringify(r.error));
    return r.result;
  };
  const evaluate = async <T>(expression: string): Promise<T> => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r?.result?.value as T;
  };
  await send("Runtime.enable");
  await send("Page.enable");

  const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
  const VK: Record<string, number> = { Slash: 191, ArrowLeft: 37, KeyV: 86, KeyZ: 90, KeyS: 83, Enter: 13, Backspace: 8 };
  const press = async (key: string, code: string, modifiers = 0, repeats = 0) => {
    const text = key.length === 1 && !(modifiers & (MOD.ctrl | MOD.meta)) ? key : undefined;
    const base = { key, code, modifiers, windowsVirtualKeyCode: VK[code] ?? 0 };
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text } : {}) });
    for (let i = 0; i < repeats; i++) await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, autoRepeat: true, ...(text ? { text } : {}) });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const counts = () => evaluate<Record<string, number>>("({...window.counts})");
  const reset = () => evaluate("window.counts = {}, true");
  const focus = (sel: string) => evaluate(`document.querySelector(${JSON.stringify(sel)}).focus(), document.activeElement?.id`);

  for (const platform of ["mac", "windows"] as const) {
    const mod = platform === "mac" ? MOD.meta : MOD.ctrl;
    await send("Page.navigate", { url: `data:text/html,<!doctype html><title>Atajos</title><div id=root></div>` });
    await sleep(200);
    await evaluate(`window.javHotkeysPlatform = "${platform}"; ${script}; true`);
    await until(() => evaluate<boolean>("typeof window.setMounted === 'function'"), 5000, 20);
    const perMount = await evaluate<number>("window.registrations()");

    // StrictMode: el doble montaje de desarrollo no deja registros duplicados.
    await focus("#plain");
    await press("?", "Slash", MOD.shift);
    assert.equal((await counts())["editor.shortcuts"], 1, `${platform}: ? una vez con StrictMode`);
    await evaluate("window.setMounted(false), true");
    await sleep(50);
    assert.equal(await evaluate<number>("window.registrations()"), 0, `${platform}: desmontar borra todos los registros`);
    await reset();
    await press("?", "Slash", MOD.shift);
    assert.equal((await counts())["editor.shortcuts"], undefined, `${platform}: desmontado no responde`);
    for (let i = 0; i < 3; i++) { await evaluate("window.setMounted(true), true"); await sleep(30); await evaluate("window.setMounted(false), true"); await sleep(30); }
    await evaluate("window.setMounted(true), true");
    await sleep(50);
    assert.equal(await evaluate<number>("window.registrations()"), perMount, `${platform}: volver a montar no acumula registros`);
    await press("?", "Slash", MOD.shift);
    assert.equal((await counts())["editor.shortcuts"], 1, `${platform}: tras remontar, una sola llamada`);

    // Repetición: `once` ignora la tecla mantenida; `allow` repite.
    await reset();
    await press("?", "Slash", MOD.shift, 5);
    await press("ArrowLeft", "ArrowLeft", 0, 5);
    const rep = await counts();
    assert.equal(rep["editor.shortcuts"], 1, `${platform}: ? mantenida no repite`);
    assert.equal(rep["editor.nudge"], 6, `${platform}: las flechas repiten`);
    // Dos pulsaciones deliberadas de borrar cuentan dos (la confirmación de borrado grande sigue funcionando).
    await press("Backspace", "Backspace");
    await press("Backspace", "Backspace", 0, 3);
    assert.equal((await counts())["editor.delete"], 2, `${platform}: dos pulsaciones = dos; la repetición no cuenta`);

    // Escribir en campos: ni letras ni ⌘Z del documento; guardar en el IDE sí.
    for (const field of ["#field", "#area"]) {
      await reset();
      await focus(field);
      await press("v", "KeyV");
      await press("z", "KeyZ", mod);
      await press("s", "KeyS", mod);
      await press("Enter", "Enter");
      const c = await counts();
      assert.equal(c["tool.select"], undefined, `${platform} ${field}: V escribe`);
      assert.equal(c["editor.undo"], undefined, `${platform} ${field}: ⌘Z es del campo`);
      assert.equal(c["editor.enter"], undefined, `${platform} ${field}: Enter es del campo`);
      assert.equal(c["ide.save"], 1, `${platform} ${field}: guardar en el IDE vale escribiendo`);
    }
    // Enter sobre un botón lo activa; no entra en el grupo (guarda `controlOwnsKey`, la misma que usa el editor).
    await reset();
    await focus("#btn");
    await press("Enter", "Enter");
    assert.equal((await counts())["editor.enter"], undefined, `${platform}: Enter en un botón es del botón`);
    // La compatibilidad «⌘ o Ctrl»: el modificador del otro sistema también deshace.
    await reset();
    await focus("#plain");
    await press("z", "KeyZ", MOD.ctrl);
    await press("z", "KeyZ", MOD.meta);
    assert.equal((await counts())["editor.undo"], 2, `${platform}: ⌘Z y Ctrl+Z deshacen`);
    console.log(`${platform}: StrictMode, repetición, campos, botón y «⌘ o Ctrl»: correcto (${perMount} registros por montaje)`);
  }
  assert.deepEqual(errors, [], "sin errores de JavaScript en la página");
  ws.close();
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  try { if (chrome.pid) process.kill(-chrome.pid, "SIGKILL"); } catch { chrome.kill("SIGKILL"); }
  await rm(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
