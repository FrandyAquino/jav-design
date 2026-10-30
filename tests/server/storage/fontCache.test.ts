import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { googleFontBySlug } from "../../../src/core/render/googleFonts.ts";
import {
  FONT_CSS_MAX_AGE_MS,
  GoogleFontCache,
  MAX_FONT_FILE_BYTES,
  fontFileId,
  rebuildGoogleCss,
  sourceCssUrl,
} from "../../../src/server/storage/fontCache.ts";

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "jav-fonts-"));
  dirs.push(d);
  return d;
}

const GS = (n: string) => `https://fonts.gstatic.com/s/roboto/v51/${n}.woff2`;
const face = (family: string, url: string, extra = "") => `@font-face {
  font-family: '${family}';
  font-style: normal;
  font-weight: 100 900;
  font-stretch: 100%;
  font-display: swap;
  src: url(${url}) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+52, U+6f;${extra}
}`;
const ROBOTO_CSS = [
  "/* latin */",
  face("Roboto", GS("latin")),
  face("Roboto", GS("greek")),
  face("Roboto", GS("cyrillic")),
].join("\n");
const woff2 = (size = 64, fill = 1) => Buffer.concat([Buffer.from("wOF2", "latin1"), Buffer.alloc(size - 4, fill)]);

interface Call {
  url: string;
  init: RequestInit | undefined;
}
type Route = (url: string) => Response | Promise<Response>;
function fakeFetch(route: Route) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return route(url);
  }) as typeof fetch;
  return { calls, impl };
}
const cssResponse = (css: string) => new Response(css, { status: 200, headers: { "content-type": "text/css" } });
const byUrl = (map: Record<string, () => Response>): Route => (url) => {
  if (url.startsWith("https://fonts.googleapis.com/css2?")) return map.css?.() ?? new Response("", { status: 400 });
  return map[url]?.() ?? new Response("", { status: 404 });
};
const offlineRoute: Route = () => {
  throw new TypeError("fetch failed");
};

test("slug fuera del catálogo o mal formado → not-found sin tocar la red", async () => {
  const { calls, impl } = fakeFetch(() => cssResponse(ROBOTO_CSS));
  const cache = new GoogleFontCache({ dir: tmp(), offline: false, fetch: impl });
  for (const slug of ["no-existe-xyz", "../roboto", "Roboto", "", "roboto/..", "a".repeat(65), "__proto__", "constructor"]) {
    assert.deepEqual(await cache.css(slug, false), { reason: "not-found" }, slug);
  }
  assert.equal(calls.length, 0);
  assert.equal(await cache.file("../../etc/passwd"), null);
  assert.equal(await cache.file("A".repeat(32)), null);
  assert.equal(calls.length, 0);
});

test("rebuildGoogleCss: lista blanca, familia pedida, solo gstatic y url reescritas", () => {
  const source = [
    "@import url(https://evil.example/x.css);",
    "/* comentario } @font-face { */",
    face("Roboto", GS("ok"), "\n  color: red;\n  background: url(https://evil.example/b.png);"),
    face("Evil", GS("ajena")),
    face("Roboto", "https://evil.example/s/roboto/x.woff2"),
    face("Roboto", "https://fonts.gstatic.com.evil.example/s/x.woff2"),
    face("Roboto", "http://fonts.gstatic.com/s/roboto/v1/x.woff2"),
    face("Roboto", GS("dup"), "\n  font-weight: 400;"),
    "@font-face { font-family: 'Roboto'; font-style: oblique; font-weight: 400; src: url(" + GS("oblique") + ") format('woff2'); }",
    "@font-face { font-family: 'Roboto'; font-style: normal; font-weight: 400; src: url(" + GS("ttf") + ") format('truetype'); }",
    "@font-face { font-family: 'Roboto'; font-style: normal; font-weight: 400; unicode-range: U+0000-00FF;}</style><script>; src: url(" + GS("x") + ") format('woff2'); }",
    "body { font-family: 'Roboto'; }",
  ].join("\n");
  const { css, files } = rebuildGoogleCss(source, "Roboto");
  assert.deepEqual([...files.values()], [GS("ok")]);
  const id = fontFileId(GS("ok"));
  assert.equal(
    css,
    `/* Roboto · Google Fonts vía Jav Design */
@font-face {
  font-family: "Roboto";
  font-style: normal;
  font-weight: 100 900;
  font-stretch: 100%;
  font-display: swap;
  src: url(/api/fonts/google/files/${id}.woff2) format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+52, U+6f;
}
`,
  );
  for (const bad of ["evil", "@import", "color", "background", "script", "gstatic"]) assert.ok(!css.includes(bad), bad);
  // Vistas previas con text=: /l/font?kit=…
  const preview = `https://fonts.gstatic.com/l/font?kit=KFO7CnqEu92Fr1ME7kSn66aGLdTylUAMW36eA1EfUTCKOIl4&skey=a0a0114a1dcab3ac&v=v51`;
  assert.equal(rebuildGoogleCss(face("Roboto", preview), "Roboto").files.get(fontFileId(preview)), preview);
  assert.equal(rebuildGoogleCss(face("Roboto", preview + "&x=1"), "Roboto").files.size, 0);
});

test("css: descarga con hosts fijos, redirect error y UA de Chrome; guarda con permisos; segunda vez desde disco", async () => {
  const dir = tmp();
  const { calls, impl } = fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) }));
  const cache = new GoogleFontCache({ dir, offline: false, fetch: impl });
  const roboto = googleFontBySlug("roboto")!;
  const r = await cache.css("roboto", false);
  assert.ok("css" in r);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, sourceCssUrl(roboto, false));
  assert.equal(calls[0].url, "https://fonts.googleapis.com/css2?family=Roboto:ital,wght@0,100..900;1,100..900&display=swap");
  assert.equal(calls[0].init?.redirect, "error");
  assert.ok(calls[0].init?.signal instanceof AbortSignal);
  assert.match(String((calls[0].init?.headers as Record<string, string>)["user-agent"]), /Chrome\/\d+/);
  assert.equal((r.css.match(/@font-face/g) ?? []).length, 3);
  assert.equal((r.css.match(/url\(\/api\/fonts\/google\/files\/[a-f0-9]{32}\.woff2\)/g) ?? []).length, 3);

  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "css")).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "files")).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, "css", "roboto.css")).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(dir, "files", `${fontFileId(GS("latin"))}.url`), "utf8"), GS("latin"));

  assert.deepEqual(await cache.css("roboto", false), r);
  assert.equal(calls.length, 1, "la segunda vez sale de la caché");

  const p = await cache.css("roboto", true);
  assert.ok("css" in p);
  assert.equal(calls[1].url, "https://fonts.googleapis.com/css2?family=Roboto:wght@400&display=swap&text=Roboto");
  assert.ok(existsSync(join(dir, "css", "roboto.preview.css")));
});

test("file: baja el woff2 de su URL de origen, valida wOF2 y 0600; luego sin red", async () => {
  const dir = tmp();
  const bytes = woff2(200);
  const { calls, impl } = fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS), [GS("latin")]: () => new Response(bytes) }));
  const cache = new GoogleFontCache({ dir, offline: false, fetch: impl });
  assert.ok("css" in (await cache.css("roboto", false)));
  const id = fontFileId(GS("latin"));
  assert.deepEqual(await cache.file(id), bytes);
  assert.equal(calls.at(-1)?.url, GS("latin"));
  assert.equal(calls.at(-1)?.init?.redirect, "error");
  assert.equal(statSync(join(dir, "files", `${id}.woff2`)).mode & 0o777, 0o600);
  const n = calls.length;
  assert.deepEqual(await cache.file(id), bytes);
  assert.equal(calls.length, n);
  // Sin hoja previa no se conoce el origen: no se pide nada.
  assert.equal(await cache.file("0".repeat(32)), null);
  assert.equal(calls.length, n);
  // Offline sigue sirviendo lo descargado.
  assert.deepEqual(await new GoogleFontCache({ dir, offline: true, fetch: fakeFetch(offlineRoute).impl }).file(id), bytes);
});

test("file: > 4 MB o sin firma wOF2 → null y nada en disco", async () => {
  const dir = tmp();
  const big = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(MAX_FONT_FILE_BYTES)]);
  const chunked = () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(1024 * 1024));
          c.close();
        },
      }),
    );
  const { impl } = fakeFetch(
    byUrl({
      css: () => cssResponse(ROBOTO_CSS),
      [GS("latin")]: () => new Response(big),
      [GS("greek")]: () => new Response(Buffer.from("<html>no es una fuente</html>")),
      [GS("cyrillic")]: chunked,
    }),
  );
  const cache = new GoogleFontCache({ dir, offline: false, fetch: impl });
  assert.ok("css" in (await cache.css("roboto", false)));
  for (const n of ["latin", "greek", "cyrillic"]) assert.equal(await cache.file(fontFileId(GS(n))), null, n);
  assert.deepEqual(readdirSync(join(dir, "files")).filter((f) => !f.endsWith(".url")), []);
});

test("offline: sin caché → offline sin llamar a fetch; con caché → la sirve", async () => {
  const dir = tmp();
  const off = fakeFetch(() => cssResponse(ROBOTO_CSS));
  assert.deepEqual(await new GoogleFontCache({ dir, offline: true, fetch: off.impl }).css("roboto", false), { reason: "offline" });
  assert.equal(off.calls.length, 0);
  const online = fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) }));
  const r = await new GoogleFontCache({ dir, offline: false, fetch: online.impl }).css("roboto", false);
  assert.ok("css" in r);
  assert.deepEqual(await new GoogleFontCache({ dir, offline: true, fetch: off.impl }).css("roboto", false), r);
  assert.equal(off.calls.length, 0);
});

test("red caída: sin caché → offline; Google responde mal → error; hoja vieja → se sirve la vieja", async () => {
  const dir = tmp();
  assert.deepEqual(await new GoogleFontCache({ dir, offline: false, fetch: fakeFetch(offlineRoute).impl }).css("roboto", false), { reason: "offline" });
  const bad = fakeFetch(() => new Response("nope", { status: 500 }));
  assert.deepEqual(await new GoogleFontCache({ dir, offline: false, fetch: bad.impl }).css("roboto", false), { reason: "error" });
  const empty = fakeFetch(() => cssResponse("@import url(https://evil.example/x.css);"));
  assert.deepEqual(await new GoogleFontCache({ dir, offline: false, fetch: empty.impl }).css("roboto", false), { reason: "error" });

  const first = await new GoogleFontCache({ dir, offline: false, fetch: fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) })).impl }).css("roboto", false);
  assert.ok("css" in first);
  const later = Date.now() + FONT_CSS_MAX_AGE_MS + 1000;
  const down = fakeFetch(offlineRoute);
  const stale = await new GoogleFontCache({ dir, offline: false, fetch: down.impl, now: () => later }).css("roboto", false);
  assert.deepEqual(stale, first);
  assert.equal(down.calls.length, 1, "intentó refrescarla");
  // Con red, la hoja vieja se refresca.
  const newer = ROBOTO_CSS.replace(/latin/g, "latin2");
  const up = fakeFetch(byUrl({ css: () => cssResponse(newer) }));
  const refreshed = await new GoogleFontCache({ dir, offline: false, fetch: up.impl, now: () => later }).css("roboto", false);
  assert.ok("css" in refreshed && refreshed.css.includes(fontFileId(GS("latin2"))));
});

test("enlaces simbólicos en la caché no se siguen", async () => {
  const dir = tmp();
  const outside = tmp();
  const cache = new GoogleFontCache({ dir, offline: true, fetch: fakeFetch(offlineRoute).impl });
  assert.deepEqual(await cache.css("roboto", false), { reason: "offline" }); // crea las carpetas
  const id = fontFileId(GS("latin"));
  writeFileSync(join(outside, "secreto.woff2"), woff2());
  symlinkSync(join(outside, "secreto.woff2"), join(dir, "files", `${id}.woff2`));
  writeFileSync(join(outside, "x.css"), "@font-face{}");
  symlinkSync(join(outside, "x.css"), join(dir, "css", "roboto.css"));
  assert.equal(await cache.file(id), null);
  assert.deepEqual(await cache.css("roboto", false), { reason: "offline" });

  // Una carpeta de la caché que es un enlace → error, nunca escribe a través de ella.
  const dir2 = tmp();
  symlinkSync(outside, join(dir2, "css"));
  const c2 = new GoogleFontCache({ dir: dir2, offline: false, fetch: fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) })).impl });
  assert.deepEqual(await c2.css("roboto", false), { reason: "error" });
  assert.ok(lstatSync(join(dir2, "css")).isSymbolicLink());

  // Escribir sobre un enlace sustituye el enlace, no su destino.
  const dir3 = tmp();
  const c3 = new GoogleFontCache({ dir: dir3, offline: false, fetch: fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) })).impl });
  assert.deepEqual(await c3.css("inter", false), { reason: "error" }); // crea carpetas (familia ajena → sin bloques)
  symlinkSync(join(outside, "x.css"), join(dir3, "css", "roboto.css"));
  assert.ok("css" in (await c3.css("roboto", false)));
  assert.equal(readFileSync(join(outside, "x.css"), "utf8"), "@font-face{}");
});

test("una .url manipulada no se descarga", async () => {
  const dir = tmp();
  const { calls, impl } = fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) }));
  const cache = new GoogleFontCache({ dir, offline: false, fetch: impl });
  assert.ok("css" in (await cache.css("roboto", false)));
  const id = fontFileId(GS("latin"));
  writeFileSync(join(dir, "files", `${id}.url`), "https://evil.example/x.woff2");
  const other = fontFileId(GS("greek"));
  writeFileSync(join(dir, "files", `${other}.url`), GS("latin")); // de gstatic, pero no corresponde a su id
  const n = calls.length;
  assert.equal(await cache.file(id), null);
  assert.equal(await cache.file(other), null);
  assert.equal(calls.length, n);
});

test("cuota: al pasarla se borran los woff2 menos usados", async () => {
  const dir = tmp();
  const { impl } = fakeFetch(
    byUrl({
      css: () => cssResponse(ROBOTO_CSS),
      [GS("latin")]: () => new Response(woff2(100, 1)),
      [GS("greek")]: () => new Response(woff2(100, 2)),
      [GS("cyrillic")]: () => new Response(woff2(100, 3)),
    }),
  );
  const cache = new GoogleFontCache({ dir, offline: false, fetch: impl, quotaBytes: 250 });
  assert.ok("css" in (await cache.css("roboto", false)));
  const [a, b, c] = ["latin", "greek", "cyrillic"].map((n) => fontFileId(GS(n)));
  assert.ok(await cache.file(a));
  assert.ok(await cache.file(b));
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(dir, "files", `${b}.woff2`), old, old); // b es el menos usado
  assert.ok(await cache.file(c));
  const left = readdirSync(join(dir, "files")).filter((f) => f.endsWith(".woff2")).sort();
  assert.deepEqual(left, [`${a}.woff2`, `${c}.woff2`].sort());
});

test("dos peticiones a la vez comparten una descarga", async () => {
  const { calls, impl } = fakeFetch(byUrl({ css: () => cssResponse(ROBOTO_CSS) }));
  const cache = new GoogleFontCache({ dir: tmp(), offline: false, fetch: impl });
  const [x, y] = await Promise.all([cache.css("roboto", false), cache.css("roboto", false)]);
  assert.deepEqual(x, y);
  assert.equal(calls.length, 1);
});
