import assert from "node:assert/strict";
import { test } from "node:test";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { NOT_OVERRIDABLE } from "../../../src/core/model/schema.ts";
import { webFrameName, webFrameOf, webFrameUrl, webFrameWrites } from "../../../src/core/model/webFrame.ts";

test("webFrameUrl: forma canónica sin consulta, fragmento ni credenciales", () => {
  assert.equal(webFrameUrl("ejemplo.com"), "https://ejemplo.com/");
  assert.equal(webFrameUrl("https://Ejemplo.com/a/b?x=1#y"), "https://ejemplo.com/a/b");
  assert.equal(webFrameUrl("http://localhost:3000/app"), "http://localhost:3000/app");
  for (const bad of ["", "javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://u:p@ejemplo.com/", "http://0.0.0.0/", "http://127.0.0.1:4573/", "http://localhost:5173/", 42, null, "https://" + "a".repeat(3000) + ".com"]) {
    assert.equal(webFrameUrl(bad), null, String(bad).slice(0, 40));
  }
});

test("webFrameOf solo acepta frames con datos canónicos", () => {
  assert.deepEqual(webFrameOf({ type: "frame", web: { url: "https://ejemplo.com/", device: "mobile" } }), { url: "https://ejemplo.com/", device: "mobile" });
  assert.equal(webFrameOf({ type: "frame", web: { url: "https://ejemplo.com/?a=1", device: "mobile" } }), null);
  assert.equal(webFrameOf({ type: "frame", web: { url: "https://ejemplo.com/", device: "tv" } }), null);
  assert.equal(webFrameOf({ type: "text", web: { url: "https://ejemplo.com/", device: "mobile" } }), null);
  assert.equal(webFrameName("https://ejemplo.com:8080/x"), "ejemplo.com:8080");
});

test("web no va en overrides y un documento importado con datos hostiles no valida", () => {
  assert.ok((NOT_OVERRIDABLE as readonly string[]).includes("web"));
  const doc = (web: unknown) => ({ format: "jav", version: 2, variables: {}, pages: [{ id: "p", name: "P", children: [{ id: "w", type: "frame", web, children: [] }] }] });
  assert.doesNotThrow(() => validateDocument(doc({ url: "https://ejemplo.com/", device: "desktop" })));
  for (const web of [{ url: "javascript:alert(1)", device: "desktop" }, { url: "https://ejemplo.com/?s=1", device: "desktop" }, { url: "https://ejemplo.com/", device: "desktop", autoplay: true }]) {
    assert.throws(() => validateDocument(doc(web)));
  }
});

test("webFrameWrites detecta altas, cambios y duplicados, no las bajas", () => {
  const page = (children: unknown[]) => ({ pages: [{ id: "p", name: "P", children }] }) as never;
  const a = { id: "a", type: "frame", web: { url: "https://a.com/", device: "desktop" } };
  assert.deepEqual(webFrameWrites(page([a]), page([a])), []);
  assert.deepEqual(webFrameWrites(page([]), page([a])), ["a"]);
  assert.deepEqual(webFrameWrites(page([a]), page([a, { ...a, id: "b" }])), ["b"]);
  assert.deepEqual(webFrameWrites(page([a]), page([{ ...a, web: { url: "https://b.com/", device: "desktop" } }])), ["a"]);
  assert.deepEqual(webFrameWrites(page([a]), page([{ id: "a", type: "frame" }])), []);
});

test("webFrameUrl: una ruta privada se reduce al origen y un host con forma de secreto no se guarda", async () => {
  const { webFrameAddress } = await import("../../../src/core/model/webFrame.ts");
  for (const raw of [
    "https://app.test/invite/9f8e7d6c5b4a39281706f5e4d3c2b1a0",
    "https://app.test/reset-password/abc",
    "https://app.test/auth/callback",
    "https://app.test/magic-link/x",
    "https://app.test/u/persona@correo.com",
    "https://app.test/s/eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl",
    "https://app.test/%25252525E0",
    "https://accounts.google.com/signin/v2",
  ]) {
    const origin = new URL(raw).origin;
    assert.deepEqual(webFrameAddress(raw), { url: `${origin}/`, redacted: true }, raw);
    assert.equal(webFrameUrl(raw), `${origin}/`);
  }
  assert.equal(webFrameUrl("https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4.ejemplo.com/"), null);
  assert.deepEqual(webFrameAddress("https://ejemplo.com/precios"), { url: "https://ejemplo.com/precios", redacted: false });
  assert.deepEqual(webFrameAddress("https://login.ejemplo.com/"), { url: "https://login.ejemplo.com/", redacted: false });
  // Validar: un `.jav` que ya traía la ruta privada no pasa el esquema.
  const doc = (url: string) => ({ format: "jav", version: 2, variables: {}, pages: [{ id: "p", name: "P", children: [{ id: "w", type: "frame", web: { url, device: "desktop" }, children: [] }] }] });
  assert.throws(() => validateDocument(doc("https://app.test/invite/9f8e7d6c5b4a39281706f5e4d3c2b1a0")));
  assert.equal(webFrameOf({ type: "frame", web: { url: "https://app.test/reset-password/abc", device: "desktop" } }), null);
});

test("repairDocument: al quitar una dirección cuyo host se rechaza, el nombre automático no lo sigue publicando", async () => {
  const { repairDocument } = await import("../../../src/core/model/schema.ts");
  const host = "sk-live-9f8e7d6c5b4a39281706f5e4d3c2b1a0.ejemplo.com";
  assert.equal(webFrameUrl(`https://${host}/`), null);
  const make = (name: string, url: string) => ({ format: "jav", version: 2, name: "D", variables: {}, pages: [{ id: "p", name: "P", children: [{ id: "w", type: "frame", name, web: { url, device: "desktop" }, children: [] }] }] }) as never as Parameters<typeof repairDocument>[0];
  const nodeOf = (d: object) => (d as { pages: { children: { name?: string; web?: unknown }[] }[] }).pages[0]!.children[0]!;
  const bad = make(host, `https://${host}/x`);
  assert.deepEqual(repairDocument(bad).sort(), ["w.name", "w.web"]);
  assert.equal(nodeOf(bad).name, "Web");
  assert.equal(nodeOf(bad).web, undefined);
  // Un nombre puesto por la persona y un host normal (dirección con consulta) se conservan.
  const named = make("Portada", `https://${host}/x`);
  repairDocument(named);
  assert.equal(nodeOf(named).name, "Portada");
  const normal = make("ejemplo.com", "https://ejemplo.com/?q=1");
  assert.deepEqual(repairDocument(normal), ["w.web"]);
  assert.equal(nodeOf(normal).name, "ejemplo.com");
});
