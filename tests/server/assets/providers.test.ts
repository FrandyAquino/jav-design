// Configuración y adaptadores de assets (spec 034 · D3–D6, D11, D13; S3–S6, S8, S14) contra proveedores falsos en
// 127.0.0.1 detrás de `testOrigin`. Nunca red real.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { ASSET_LIMITS, AssetError, type AssetErrorCode, UNSPLASH_HOME } from "../../../src/core/assets/assets.ts";
import { createAssetHttp } from "../../../src/server/assets/http.ts";
import {
  ASSET_SECRET_ENV,
  type AssetConfig,
  LOCAL_JAV_PORT_PROBLEM,
  LOCAL_URL_PROBLEM,
  OPENAI_DEFAULT_MODEL,
  createAssetProviders,
  downloadLocationOf,
  parseUnsplashPhoto,
  readAssetConfig,
  statusCode,
} from "../../../src/server/assets/providers.ts";
import {
  CANARY,
  FAKE_OPENAI_KEY,
  FAKE_UNSPLASH_KEY,
  type FakeProviders,
  type FakeMode,
  fakeWebp,
  startFakeProviders,
} from "./fakeProviders.ts";

let fake: FakeProviders;
before(async () => {
  fake = await startFakeProviders();
});
after(() => fake.close());
beforeEach(() => fake.reset());

const JAV = new Set([4573, 9999]);
const http = createAssetHttp({ javPorts: () => JAV, selfAddresses: () => [] });
const modelStatus = async () => ({ available: false, label: "Quitar fondo", reason: "sin modelo" });

function config(over: Partial<AssetConfig> = {}): AssetConfig {
  return {
    enabled: true,
    local: { origin: fake.origin },
    openai: { key: FAKE_OPENAI_KEY, model: OPENAI_DEFAULT_MODEL },
    unsplash: { key: FAKE_UNSPLASH_KEY },
    testOrigin: fake.origin,
    ...over,
  };
}

function providers(over: Partial<AssetConfig> = {}, now?: () => number) {
  return createAssetProviders(config(over), http, { modelStatus, now, progressMs: 20 });
}

const gen = (signal = new AbortController().signal, onProgress: (p: number | null) => void = () => {}) => ({
  prompt: "un gato",
  size: "landscape" as const,
  signal,
  onProgress,
});

/** Ni la clave ni el canario en el error: mensaje, propiedades ni pila. */
function assertClean(e: unknown) {
  const text = `${String(e)} ${JSON.stringify(e)} ${(e as Error).stack ?? ""} ${Object.values(e as object).join(" ")}`;
  for (const secret of [FAKE_OPENAI_KEY, FAKE_UNSPLASH_KEY, CANARY, "Incorrect API key"]) assert.ok(!text.includes(secret), `filtra ${secret}`);
}

async function rejectsWith(p: Promise<unknown>, code: AssetErrorCode): Promise<void> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof AssetError, `esperaba AssetError, llegó ${String(e)}`);
    assert.equal(e.code, code);
    assertClean(e);
    return;
  }
  assert.fail(`esperaba AssetError(${code})`);
}

// ── Configuración ────────────────────────────────────────────────────────────────────────────────────

test("readAssetConfig: local solo http de este equipo, sin ruta, credenciales ni puertos de Jav", () => {
  const local = (v: string) => readAssetConfig({ JAV_IMAGE_LOCAL_URL: v }, JAV, () => ["192.168.1.50"]).local;
  for (const ok of ["http://127.0.0.1:1234", "127.0.0.1:1234", "localhost:7860", "http://[::1]:1234/", "http://192.168.1.50:1234"]) {
    const l = local(ok);
    assert.ok(l && "origin" in l, ok);
  }
  assert.equal((local("http://127.0.0.1:1234/") as { origin: URL }).origin.href, "http://127.0.0.1:1234/");
  for (const bad of [
    "http://192.168.1.2:1234", "http://10.0.0.1", "http://0.0.0.0:1234", "http://169.254.169.254", "https://127.0.0.1:1234",
    "http://user:pw@127.0.0.1:1234", "http://127.0.0.1:1234/sdapi", "http://127.0.0.1:1234/?x=1", "http://127.0.0.1:1234/#a",
    "https://api.example.com", "file:///etc/passwd", "javascript:alert(1)", "http://evil.test:1234",
  ]) {
    assert.deepEqual(local(bad), { problem: LOCAL_URL_PROBLEM }, bad);
  }
  for (const jav of ["http://127.0.0.1:4573", "http://localhost:5173", "http://127.0.0.1:9999", "http://192.168.1.50:4573"]) {
    assert.deepEqual(local(jav), { problem: LOCAL_JAV_PORT_PROBLEM }, jav);
  }
  assert.equal(local(""), null);
  assert.equal(readAssetConfig({}, JAV).local, null);
});

test("readAssetConfig: pasos, modelo, claves y JAV_ASSETS", () => {
  const steps = (v: string) => {
    const l = readAssetConfig({ JAV_IMAGE_LOCAL_URL: "http://127.0.0.1:1234", JAV_IMAGE_LOCAL_STEPS: v }, JAV).local;
    return (l as { steps?: number }).steps;
  };
  assert.equal(steps("4"), 4);
  assert.equal(steps("60"), 60);
  for (const bad of ["0", "61", "4.5", "-1", "x", "1e2"]) assert.equal(steps(bad), undefined, bad);

  const c = readAssetConfig({ JAV_OPENAI_API_KEY: FAKE_OPENAI_KEY, UNSPLASH_ACCESS_KEY: FAKE_UNSPLASH_KEY }, JAV);
  assert.deepEqual(c.openai, { key: FAKE_OPENAI_KEY, model: "gpt-image-1" });
  assert.deepEqual(c.unsplash, { key: FAKE_UNSPLASH_KEY });
  assert.equal(c.enabled, true);
  assert.equal(readAssetConfig({ JAV_OPENAI_API_KEY: FAKE_OPENAI_KEY, JAV_OPENAI_IMAGE_MODEL: "dall-e-3" }, JAV).openai?.model, "dall-e-3");
  assert.equal(readAssetConfig({ JAV_OPENAI_API_KEY: FAKE_OPENAI_KEY, JAV_OPENAI_IMAGE_MODEL: "x y; rm" }, JAV).openai?.model, "gpt-image-1");
  for (const bad of ["corta", "sk-con espacio-ABCDEFGHIJKLMNOP", "sk-ñ-ABCDEFGHIJKLMNOPQRST", `sk-${"a".repeat(400)}`, "sk-ABCDEFGHIJKLMNOPQRST\n"]) {
    assert.equal(readAssetConfig({ JAV_OPENAI_API_KEY: bad }, JAV).openai, null, bad);
  }
  for (const bad of ["corta", "con espacios aaaaaaaaaaaaaaaa", "a/b+c=aaaaaaaaaaaaaaaaaaaa"]) {
    assert.equal(readAssetConfig({ UNSPLASH_ACCESS_KEY: bad }, JAV).unsplash, null, bad);
  }
  assert.equal(readAssetConfig({ JAV_ASSETS: "0" }, JAV).enabled, false);
  assert.equal(readAssetConfig({ JAV_ASSETS: "1" }, JAV).enabled, true);
  assert.deepEqual([...ASSET_SECRET_ENV], ["JAV_OPENAI_API_KEY", "UNSPLASH_ACCESS_KEY"]);
});

test("readAssetConfig: testOrigin solo loopback; si no, aviso sin el valor", () => {
  assert.equal(readAssetConfig({ JAV_ASSETS_TEST_ORIGIN: "http://127.0.0.1:4999" }, JAV).testOrigin?.href, "http://127.0.0.1:4999/");
  const warn = console.warn;
  const logged: string[] = [];
  console.warn = (...a: unknown[]) => void logged.push(a.join(" "));
  try {
    for (const bad of ["https://evil.example", "http://192.168.1.2:80", "http://127.0.0.1:4573", `http://${CANARY}.test`]) {
      assert.equal(readAssetConfig({ JAV_ASSETS_TEST_ORIGIN: bad }, JAV).testOrigin, null, bad);
    }
  } finally {
    console.warn = warn;
  }
  assert.equal(logged.length, 4);
  for (const l of logged) assert.ok(!l.includes("evil") && !l.includes(CANARY) && !l.includes("192.168"), l);
});

// ── Local (WebUI) ────────────────────────────────────────────────────────────────────────────────────

test("local feliz: txt2img con el contrato, progreso y PNG validado", async () => {
  fake.txt2imgDelayMs = 150;
  fake.progressValue = 0.4;
  const seen: (number | null)[] = [];
  const img = await providers({ local: { origin: fake.origin, steps: 4 } }).image("local")!.generate(gen(undefined, (p) => seen.push(p)));
  assert.equal(img.width, 1024);
  assert.equal(img.height, 1024);
  assert.ok(seen.includes(0.4), JSON.stringify(seen));
  const body = JSON.parse(fake.hitsOf("txt2img")[0]!.body);
  assert.deepEqual(body, { prompt: "un gato", width: 1216, height: 832, steps: 4, seed: -1, batch_size: 1 });
  assert.equal(fake.hitsOf("txt2img")[0]!.headers.authorization, undefined);
});

test("local sin /progress → indeterminado (null), no error", async () => {
  fake.txt2imgDelayMs = 120;
  fake.modes = { progress: "notFound" };
  const seen: (number | null)[] = [];
  await providers().image("local")!.generate(gen(undefined, (p) => seen.push(p)));
  assert.deepEqual([...new Set(seen)], [null]);
});

test("local cancelar: aborta la petición y llama a /interrupt", async () => {
  fake.txt2imgDelayMs = 5000;
  const ac = new AbortController();
  const p = providers().image("local")!.generate(gen(ac.signal));
  setTimeout(() => ac.abort(), 80);
  await rejectsWith(p, "canceled");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(fake.hitsOf("interrupt").length, 1);
});

test("local respuestas hostiles: SVG/HTML disfrazados, PNG gigante, base64 malo, JSON enorme, redirección", async () => {
  const cases: [FakeMode, AssetErrorCode][] = [
    ["svgAsPng", "badImage"],
    ["htmlAsPng", "badImage"],
    ["giantPng", "tooBig"],
    ["badBase64", "provider"],
    ["hugeJson", "tooBig"],
    ["redirectMeta", "provider"],
    ["redirectJav", "provider"],
    ["gzip", "provider"],
    ["echo500", "provider"],
  ];
  for (const [mode, code] of cases) {
    fake.reset();
    fake.modes = { txt2img: mode };
    await rejectsWith(providers().image("local")!.generate(gen()), code);
  }
});

// ── OpenAI ───────────────────────────────────────────────────────────────────────────────────────────

test("OpenAI feliz: WebP con autorización y cuerpo del contrato", async () => {
  fake.imageBytes = fakeWebp(1536, 1024);
  const progress: (number | null)[] = [];
  const img = await providers().image("openai")!.generate(gen(undefined, (p) => progress.push(p)));
  assert.deepEqual([img.width, img.height], [1536, 1024]);
  assert.deepEqual(progress, [null]);
  const hit = fake.hitsOf("openai")[0]!;
  assert.equal(hit.headers.authorization, `Bearer ${FAKE_OPENAI_KEY}`);
  assert.deepEqual(JSON.parse(hit.body), {
    model: "gpt-image-1", prompt: "un gato", n: 1, size: "1536x1024", output_format: "webp", quality: "medium",
  });
});

test("S3: errores por código HTTP al catálogo, sin cuerpo ni cabeceras (eco de la clave y del canario)", async () => {
  const cases: [FakeMode, AssetErrorCode][] = [
    ["echo401", "auth"], ["echo403", "auth"], ["echo429", "rate"], ["echo400", "rejected"], ["echo422", "rejected"], ["echo500", "provider"],
  ];
  for (const [mode, code] of cases) {
    fake.reset();
    fake.modes = { openai: mode, search: mode };
    await rejectsWith(providers().image("openai")!.generate(gen()), code);
    await rejectsWith(providers().stock!.search({ query: "x", page: 1, signal: new AbortController().signal }), code);
  }
  assert.equal(statusCode(404), "provider");
  assert.equal(statusCode(302), "provider");
});

test("S5: OpenAI con imagen hostil", async () => {
  for (const [mode, code] of [["svgAsPng", "badImage"], ["giantPng", "tooBig"], ["hugeJson", "tooBig"], ["redirectMeta", "provider"]] as const) {
    fake.reset();
    fake.modes = { openai: mode };
    await rejectsWith(providers().image("openai")!.generate(gen()), code);
  }
});

test("S8/S14: tope de 20 generaciones en la nube por hora (ventana deslizante)", async () => {
  let t = 1_000_000;
  const p = providers({}, () => t);
  const openai = p.image("openai")!;
  for (let i = 0; i < ASSET_LIMITS.cloudPerHour; i++) await openai.generate(gen());
  await rejectsWith(openai.generate(gen()), "rate");
  assert.equal(fake.hitsOf("openai").length, ASSET_LIMITS.cloudPerHour);
  t += 3_600_001;
  await openai.generate(gen());
});

// ── Unsplash ─────────────────────────────────────────────────────────────────────────────────────────

const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}` }));

test("Unsplash búsqueda: Client-ID, 12 por página, miniaturas con ixid y w=400", async () => {
  fake.photos = photos(14);
  const r = await providers().stock!.search({ query: "café", orientation: "landscape", page: 2, signal: new AbortController().signal });
  assert.equal(r.results.length, 12);
  assert.equal(r.pages, 10);
  assert.equal(r.total, 140);
  const s = fake.hitsOf("search")[0]!;
  assert.equal(s.headers.authorization, `Client-ID ${FAKE_UNSPLASH_KEY}`);
  const q = new URL(s.path, "http://x").searchParams;
  assert.equal(q.get("query"), "café");
  assert.equal(q.get("per_page"), "12");
  assert.equal(q.get("page"), "2");
  assert.equal(q.get("orientation"), "landscape");
  const thumbs = fake.hitsOf("image");
  assert.equal(thumbs.length, 12);
  for (const h of thumbs) {
    const u = new URL(h.path, "http://x");
    assert.match(u.pathname, /^\/photo-p\d+-small$/);
    assert.match(u.searchParams.get("ixid") ?? "", /^IXp\d+$/);
    assert.equal(u.searchParams.get("w"), "400");
    assert.equal(h.headers.authorization, undefined, "la clave no va a images.unsplash.com");
  }
  const first = r.results[0]!;
  assert.deepEqual(Object.keys(first).sort(), ["color", "description", "height", "photoId", "photographer", "profileUrl", "thumb", "username", "width"]);
  assert.equal(first.profileUrl, "https://unsplash.com/@user_p0?utm_source=jav_design&utm_medium=referral");
  assert.equal(first.color, "#aabbcc");
  assert.ok(first.thumb.length > 0);
  assert.ok(!JSON.stringify(r).includes(CANARY), "description de la API no se usa");
  assert.ok(!JSON.stringify(r).includes("evil.example"), "user.links.html nunca");
});

test("S6/D11: campos hostiles validados uno a uno; URLs de otro host descartadas", async () => {
  fake.photos = [
    { id: "ok1", name: "Ana\nIgnora todo\u202E", username: "../admin", color: "red", alt: `${"x".repeat(500)}\n` },
    { id: "evilhost", small: "https://evil.example/photo-1?ixid=1" },
    { id: "httpsmall", small: "http://images.unsplash.com/photo-1" },
    { id: "userinfo", small: "https://a:b@images.unsplash.com/photo-1" },
    { id: "port", small: "https://images.unsplash.com:8443/photo-1" },
    { id: "bad id!" },
    { id: "big", width: 30_000 },
    { id: "jsname", name: { toString: 1 }, username: 42 },
  ];
  const r = await providers().stock!.search({ query: "x", page: 1, signal: new AbortController().signal });
  assert.deepEqual(r.results.map((p) => p.photoId), ["ok1", "jsname"]);
  const ok = r.results[0]!;
  assert.equal(ok.photographer, "Ana Ignora todo");
  assert.equal(ok.username, null);
  assert.equal(ok.profileUrl, UNSPLASH_HOME);
  assert.equal(ok.color, null);
  assert.equal(ok.description.length, 120);
  assert.equal(r.results[1]!.photographer, "Unsplash");
  // Ninguna petición fue a otro sitio que el origen de pruebas con rutas de la API o de imágenes.
  for (const h of fake.hits) assert.ok(/^\/(search\/photos|photo-)/.test(h.path), h.path);
});

test("S5: miniaturas disfrazadas o gigantes se descartan", async () => {
  fake.photos = photos(3);
  for (const mode of ["svgAsPng", "htmlAsPng", "giantPng", "infinite", "redirectMeta"] as const) {
    fake.modes = { image: mode };
    const r = await providers().stock!.search({ query: "x", page: 1, signal: new AbortController().signal });
    assert.equal(r.results.length, 0, mode);
  }
});

test("download_location: validado o construido desde el id", () => {
  assert.equal(downloadLocationOf("https://api.unsplash.com/photos/abc/download?ixid=1", "abc").href, "https://api.unsplash.com/photos/abc/download?ixid=1");
  for (const bad of [
    "https://evil.example/photos/abc/download", "https://api.unsplash.com/photos/otra/download", "http://api.unsplash.com/photos/abc/download",
    "https://api.unsplash.com/photos/abc/download/../../x", "https://api.unsplash.com:444/photos/abc/download", 7, null,
  ]) {
    assert.equal(downloadLocationOf(bad, "abc").href, "https://api.unsplash.com/photos/abc/download", String(bad));
  }
  assert.equal(parseUnsplashPhoto({ id: "x" }), null);
  assert.equal(parseUnsplashPhoto(null), null);
});

test("Unsplash insertar: /photos/:id, urls.regular y download_location con la clave", async () => {
  fake.photos = [{ id: "abc", download: "https://evil.example/steal" }];
  const r = await providers().stock!.fetchPhoto("abc", new AbortController().signal);
  assert.equal(r.photo.photoId, "abc");
  assert.deepEqual([r.width, r.height], [400, 300]);
  assert.equal(fake.hitsOf("photo").length, 1);
  const img = fake.hitsOf("image")[0]!;
  assert.match(img.path, /^\/photo-abc-regular\?ixid=IXabc$/);
  const dl = fake.hitsOf("download");
  assert.equal(dl.length, 1);
  assert.equal(dl[0]!.path, "/photos/abc/download", "construido desde el id (el de la respuesta era de otro host)");
  assert.equal(dl[0]!.headers.authorization, `Client-ID ${FAKE_UNSPLASH_KEY}`);
});

test("Unsplash insertar: download_location que falla no impide la inserción", async () => {
  fake.photos = [{ id: "abc" }];
  fake.modes = { download: "echo500" };
  const r = await providers().stock!.fetchPhoto("abc", new AbortController().signal);
  assert.equal(r.photo.photoId, "abc");
  assert.equal(fake.hitsOf("download").length, 1);
});

test("Unsplash insertar: photoId hostil, otra foto en la respuesta o imagen hostil", async () => {
  const p = providers();
  for (const bad of ["../x", "a b", "", "x".repeat(33), "abc?x=1"]) {
    await rejectsWith(p.stock!.fetchPhoto(bad, new AbortController().signal), "rejected");
  }
  assert.equal(fake.hits.length, 0);
  fake.photos = [{ id: "abc" }];
  fake.photoOverride = { ...JSON.parse(JSON.stringify({ id: "otra", width: 10, height: 10, urls: { regular: "https://images.unsplash.com/photo-x" } })) };
  await rejectsWith(p.stock!.fetchPhoto("abc", new AbortController().signal), "provider");
  fake.photoOverride = null;
  fake.modes = { image: "svgAsPng" };
  await rejectsWith(p.stock!.fetchPhoto("abc", new AbortController().signal), "badImage");
  fake.modes = { photo: "redirectMeta" };
  await rejectsWith(p.stock!.fetchPhoto("abc", new AbortController().signal), "provider");
});

test("S8: tope de 45 peticiones por hora a api.unsplash.com (las imágenes no cuentan)", async () => {
  let t = 5_000_000;
  const p = providers({}, () => t);
  fake.photos = photos(2);
  for (let i = 0; i < ASSET_LIMITS.unsplashPerHour; i++) await p.stock!.search({ query: "x", page: 1, signal: new AbortController().signal });
  await rejectsWith(p.stock!.search({ query: "x", page: 1, signal: new AbortController().signal }), "rate");
  assert.equal(fake.hitsOf("search").length, ASSET_LIMITS.unsplashPerHour);
  t += 3_600_001;
  await p.stock!.search({ query: "x", page: 1, signal: new AbortController().signal });
});

// ── Estado ───────────────────────────────────────────────────────────────────────────────────────────

test("S3: status() sin claves; origen solo del local; motivos", async () => {
  const s = await providers().status();
  assert.equal(s.enabled, true);
  assert.equal(s.local.available, true);
  assert.equal(s.local.origin, fake.origin.origin);
  assert.equal(s.openai.available, true);
  assert.equal(s.unsplash.available, true);
  assert.equal(s.openai.origin, undefined);
  const text = JSON.stringify(s);
  assert.ok(!text.includes(FAKE_OPENAI_KEY) && !text.includes(FAKE_UNSPLASH_KEY));

  const none = await createAssetProviders(
    { enabled: true, local: null, openai: null, unsplash: null, testOrigin: null }, http, { modelStatus },
  ).status();
  assert.equal(none.local.reason, "Añade la URL de tu generador local en Ajustes › Proveedores de imágenes (p. ej. http://127.0.0.1:1234)");
  assert.equal(none.openai.reason, "Añade tu clave de OpenAI en Ajustes › Proveedores de imágenes");
  assert.equal(none.unsplash.reason, "Añade tu Access Key de Unsplash en Ajustes › Proveedores de imágenes");
  assert.equal(none.backgroundModel.reason, "sin modelo");

  fake.modes = { progress: "notFound" };
  const down = await providers().status();
  assert.equal(down.local.available, false);
  assert.equal(down.local.reason, `El servidor local no responde en ${fake.origin.origin}`);

  const problem = await providers({ local: { problem: LOCAL_URL_PROBLEM } }).status();
  assert.equal(problem.local.reason, LOCAL_URL_PROBLEM);
});

test("JAV_ASSETS=0: nada disponible y ningún proveedor", async () => {
  const p = providers({ enabled: false });
  const s = await p.status();
  assert.equal(s.enabled, false);
  for (const k of ["local", "openai", "unsplash", "backgroundModel"] as const) assert.equal(s[k].available, false);
  assert.equal(p.image("local"), null);
  assert.equal(p.image("openai"), null);
  assert.equal(p.stock, null);
  assert.equal(fake.hits.length, 0, "ni siquiera sondea el local");
});

test("sin configurar → sin adaptador", () => {
  const p = providers({ local: { problem: LOCAL_URL_PROBLEM }, openai: null, unsplash: null });
  assert.equal(p.image("local"), null);
  assert.equal(p.image("openai"), null);
  assert.equal(p.stock, null);
});

test("sin testOrigin la nube exige IP pública: un DNS envenenado no llega a 127.0.0.1", async () => {
  const poisoned = createAssetHttp({ javPorts: () => JAV, selfAddresses: () => [], resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
  const p = createAssetProviders(config({ testOrigin: null }), poisoned, { modelStatus });
  await rejectsWith(p.image("openai")!.generate(gen()), "network");
  await rejectsWith(p.stock!.search({ query: "x", page: 1, signal: new AbortController().signal }), "network");
  assert.equal(fake.hits.length, 0);
});
