import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_WEB_WIDTH, MIN_WEB_WIDTH, WEB_DEVICES, isWebDevice, webUserAgent } from "../../../src/core/web/devices.ts";
import {
  type AddressClass,
  type WebUrlProblem,
  BAD_PORTS,
  JAV_FIXED_PORTS,
  MAX_URL_CHARS,
  WebUrlError,
  canonicalIp,
  classAllowed,
  classifyIp,
  hostClass,
  normalizeUrlInput,
  parseCaptureAddress,
  parseWebUrl,
  portProblem,
  webUrlMessage,
} from "../../../src/core/web/urlPolicy.ts";

const JAV = new Set([4573, 4574, 5173, 4871, 9999]);

function problemOf(raw: string, ports: ReadonlySet<number> = JAV): WebUrlProblem | null {
  try {
    parseWebUrl(raw, ports);
    return null;
  } catch (err) {
    assert.ok(err instanceof WebUrlError, `${raw}: ${String(err)}`);
    assert.equal(err.message, webUrlMessage(err.problem));
    return err.problem;
  }
}

test("S1: solo http y https; el resto de esquemas se rechaza antes de nada", () => {
  for (const raw of [
    "file:///etc/passwd",
    "data:text/html,<h1>x</h1>",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "blob:https://ejemplo.com/uuid",
    "chrome://settings",
    "chrome-extension://abc/x.html",
    "about:blank",
    "ftp://ejemplo.com/",
    "ws://localhost:3000/",
    "wss://ejemplo.com/",
    "view-source:https://ejemplo.com/",
    "filesystem:https://ejemplo.com/temporary/x",
    "devtools://devtools/bundled/inspector.html",
    "gopher://ejemplo.com/",
    "localhost:3000", // sin normalizar, «localhost:» sería el esquema
  ]) {
    assert.equal(problemOf(raw), "scheme", raw);
  }
  assert.equal(problemOf("https://ejemplo.com/"), null);
  assert.equal(problemOf("HTTP://ejemplo.com/"), null);
});

test("S2: cada forma de loopback con cada puerto de Jav → javPort", () => {
  const hosts = [
    "localhost",
    "LOCALHOST.",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0x7f000001",
    "0x7f.1",
    "0177.0.0.1",
    "127.255.255.254",
    "[::1]",
    "[0:0:0:0:0:0:0:1]",
    "[::ffff:127.0.0.1]",
    "[::ffff:7f00:1]",
    "app.localhost",
    "Mi.App.LOCALHOST.",
  ];
  for (const host of hosts) {
    for (const port of JAV) {
      assert.equal(problemOf(`http://${host}:${port}/`), "javPort", `${host}:${port}`);
    }
    // Los fijos cuentan aunque el servidor no los pase.
    for (const port of JAV_FIXED_PORTS) assert.equal(problemOf(`http://${host}:${port}/`, new Set()), "javPort", `${host}:${port}`);
    assert.equal(problemOf(`http://${host}:3000/`), null, `${host}:3000 sí`);
  }
  // Puerto por defecto (80) en loopback: se permite (no es de Jav).
  assert.equal(problemOf("http://localhost/"), null);
  // En una IP literal privada también es la máquina o su red: javPort antes que la clase.
  assert.equal(problemOf("http://192.168.1.10:4573/"), "javPort");
  // En un nombre (sin resolver) o en una IP pública, 4573 es de otra máquina.
  assert.equal(problemOf("http://ejemplo.com:4573/"), null);
  assert.equal(problemOf("http://8.8.8.8:4573/"), null);
});

test("la barra admite el Vite ajeno sin relajar los puertos de importación ni los del editor", () => {
  for (const port of [5173, 4574]) {
    const url = `http://localhost:${port}/app`;
    assert.equal(parseCaptureAddress(url, new Set([4573])).port, port);
    assert.throws(() => parseCaptureAddress(url, new Set([port])), { problem: "javPort" });
    assert.throws(() => parseWebUrl(url, new Set([4573])), { problem: "javPort" });
  }
  for (const url of ["file:///tmp/test", "http://u:p@localhost:5173/", "http://0.0.0.0:5173/", "http://localhost:22/"]) {
    assert.throws(() => parseCaptureAddress(url, new Set()), WebUrlError);
  }
});

test("parseWebUrl normaliza el host como WHATWG y deja la clase literal", () => {
  const t = parseWebUrl("http://0x7f000001:3000/x?y=1", JAV);
  assert.equal(t.host, "127.0.0.1");
  assert.equal(t.literal, "loopback");
  assert.equal(t.port, 3000);
  assert.equal(t.origin, "http://127.0.0.1:3000");
  const v6 = parseWebUrl("http://[::FFFF:127.0.0.1]:8080/", JAV);
  assert.equal(v6.host, "::ffff:7f00:1");
  assert.equal(v6.literal, "loopback");
  const name = parseWebUrl("  https://Ejemplo.COM  ", JAV);
  assert.deepEqual([name.host, name.port, name.literal, name.scheme, name.href], ["ejemplo.com", 443, null, "https:", "https://ejemplo.com/"]);
  const idn = parseWebUrl("https://ñandú.es/", JAV);
  assert.equal(idn.host, "xn--and-6ma2c.es");
});

test("S3 local: 0.0.0.0 y [::] → unspecified; el resto de clases las decide el servidor", () => {
  for (const raw of ["http://0.0.0.0:3000/", "http://0:3000/", "http://0.0.0.0/", "http://[::]:3000/", "http://[::ffff:0.0.0.0]/"]) {
    assert.equal(problemOf(raw), "unspecified", raw);
  }
  // Link-local y privadas no se rechazan aquí (pueden permitirse o dar su error con el servidor).
  assert.equal(problemOf("http://169.254.169.254/"), null);
  assert.equal(parseWebUrl("http://169.254.169.254/", JAV).literal, "linkLocal");
  assert.equal(parseWebUrl("http://10.0.0.1/", JAV).literal, "private");
});

test("credenciales en la URL → credentials (también el truco de @)", () => {
  assert.equal(problemOf("http://usuario:clave@localhost:4872/"), "credentials");
  assert.equal(problemOf("http://127.0.0.1:4573@ejemplo.com/"), "credentials");
  assert.equal(problemOf("https://solo-usuario@ejemplo.com/"), "credentials");
});

test("puertos: fuera de rango y BAD_PORTS", () => {
  assert.equal(problemOf("http://localhost:0/"), "port");
  assert.equal(problemOf("http://localhost:65536/"), "port");
  assert.equal(problemOf("http://localhost:99999/"), "port");
  for (const port of [25, 6000, 10080, 6667, 22]) {
    assert.ok(BAD_PORTS.has(port));
    assert.equal(problemOf(`http://ejemplo.com:${port}/`), "badPort", String(port));
    assert.equal(problemOf(`http://localhost:${port}/`), "badPort", String(port));
  }
  assert.equal(portProblem(8080, "public", JAV), null);
  assert.equal(portProblem(4573, "public", JAV), null);
  assert.equal(portProblem(4573, "loopback", new Set()), "javPort");
  assert.equal(portProblem(9999, "private", JAV), "javPort");
  assert.equal(portProblem(1.5, "public", JAV), "port");
});

test("vacía, inválida y demasiado larga", () => {
  assert.equal(problemOf(""), "empty");
  assert.equal(problemOf("   "), "empty");
  assert.equal(problemOf("http://"), "invalid");
  assert.equal(problemOf("http://exa mple.com/"), "invalid");
  assert.equal(problemOf("http://1.2.3.256/"), "invalid");
  const base = "https://ejemplo.com/";
  assert.equal(problemOf(base + "a".repeat(MAX_URL_CHARS - base.length)), null);
  assert.equal(problemOf(base + "a".repeat(MAX_URL_CHARS - base.length + 1)), "tooLong");
});

test("classifyIp en los bordes de cada rango", () => {
  const cases: [string, AddressClass][] = [
    ["10.0.0.0", "private"],
    ["10.255.255.255", "private"],
    ["9.255.255.255", "public"],
    ["11.0.0.0", "public"],
    ["172.15.255.255", "public"],
    ["172.16.0.0", "private"],
    ["172.31.255.255", "private"],
    ["172.32.0.0", "public"],
    ["192.168.0.1", "private"],
    ["100.63.255.255", "public"],
    ["100.64.0.0", "private"],
    ["100.127.255.255", "private"],
    ["100.128.0.0", "public"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.255", "loopback"],
    ["169.254.169.254", "linkLocal"],
    ["169.254.0.1", "linkLocal"],
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "unspecified"],
    ["224.0.0.1", "reserved"],
    ["239.255.255.255", "reserved"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "reserved"],
    ["192.0.0.8", "reserved"],
    ["192.0.2.1", "reserved"],
    ["198.51.100.7", "reserved"],
    ["203.0.113.9", "reserved"],
    ["198.18.0.1", "reserved"],
    ["198.19.255.255", "reserved"],
    ["198.20.0.1", "public"],
    ["8.8.8.8", "public"],
    ["93.184.216.34", "public"],
    ["::", "unspecified"],
    ["::1", "loopback"],
    ["[::1]", "loopback"],
    ["fe80::1", "linkLocal"],
    ["fe80::1%en0", "linkLocal"],
    ["febf::1", "linkLocal"],
    ["fc00::1", "private"],
    ["fd12:3456::1", "private"],
    ["ff02::1", "reserved"],
    ["::ffff:10.0.0.1", "private"],
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:169.254.169.254", "linkLocal"],
    ["::ffff:8.8.8.8", "public"],
    ["::127.0.0.1", "loopback"],
    ["::ffff:0:7f00:1", "loopback"],
    ["64:ff9b::7f00:1", "loopback"],
    ["64:ff9b::808:808", "public"],
    ["2002:7f00:1::", "loopback"],
    ["2002:a00:1::", "private"],
    ["2001:db8::1", "reserved"],
    ["2001:2::1", "reserved"],
    ["2001:20::1", "reserved"],
    ["2001:1ff:ffff::1", "reserved"],
    ["2001:200::1", "public"],
    ["3ffe:ffff::1", "public"],
    ["3fff::1", "reserved"],
    ["3fff:fff:ffff::1", "reserved"],
    ["3fff:1000::1", "public"],
    ["5f00::1", "reserved"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", "reserved"],
    ["2606:4700:4700::1111", "public"],
    ["100::1", "reserved"],
    // Lo que no es una IP canónica nunca se permite.
    ["0177.0.0.1", "reserved"],
    ["127.1", "reserved"],
    ["no-es-ip", "reserved"],
    ["1::2::3", "reserved"],
    ["1:2:3:4:5:6:7:8:9", "reserved"],
  ];
  for (const [ip, cls] of cases) assert.equal(classifyIp(ip), cls, ip);
});

test("canonicalIp iguala formas de la misma dirección", () => {
  assert.equal(canonicalIp("::ffff:127.0.0.1"), "127.0.0.1");
  assert.equal(canonicalIp("[::FFFF:7f00:1]"), "127.0.0.1");
  assert.equal(canonicalIp("0:0:0:0:0:0:0:1"), canonicalIp("::1"));
  assert.equal(canonicalIp("ejemplo.com"), null);
});

test("hostClass: localhost y *.localhost sin DNS; IPs por classifyIp; nombres → null", () => {
  assert.equal(hostClass("localhost"), "loopback");
  assert.equal(hostClass("LOCALHOST."), "loopback");
  assert.equal(hostClass("a.b.localhost"), "loopback");
  assert.equal(hostClass("127.1"), "loopback");
  assert.equal(hostClass("2130706433"), "loopback");
  assert.equal(hostClass("0177.0.0.1"), "loopback");
  assert.equal(hostClass("[::ffff:7f00:1]"), "loopback");
  assert.equal(hostClass("169.254.169.254"), "linkLocal");
  assert.equal(hostClass("1.2.3.256"), "reserved");
  assert.equal(hostClass("ejemplo.com"), null);
  assert.equal(hostClass("localhost.ejemplo.com"), null);
  assert.equal(hostClass("notlocalhost"), null);
});

test("classAllowed: la tabla de D4 entera, con y sin allowPrivate", () => {
  const classes: AddressClass[] = ["public", "loopback", "private", "linkLocal", "unspecified", "reserved"];
  const expected = (cls: AddressClass, target: AddressClass, allow: boolean): boolean => {
    if (cls === "public") return true;
    if (cls === "loopback") return target === "loopback";
    if (cls === "private") return allow && (target === "private" || target === "loopback");
    return false;
  };
  for (const allow of [false, true]) {
    for (const cls of classes) for (const target of classes) assert.equal(classAllowed(cls, target, allow), expected(cls, target, allow), `${cls}←${target} ${allow}`);
  }
  // Destinos.
  assert.equal(classAllowed("loopback", "loopback", false), true);
  assert.equal(classAllowed("private", "private", false), false);
  assert.equal(classAllowed("private", "private", true), true);
  // Escaladas: una página pública no pide nada a loopback ni a privadas.
  assert.equal(classAllowed("loopback", "public", true), false);
  assert.equal(classAllowed("private", "public", true), false);
  assert.equal(classAllowed("loopback", "private", true), false);
  // Desde localhost sí se pueden pedir recursos de Internet.
  assert.equal(classAllowed("public", "loopback", false), true);
  assert.equal(classAllowed("linkLocal", "loopback", true), false);
});

test("normalizeUrlInput", () => {
  assert.equal(normalizeUrlInput("localhost:3000"), "http://localhost:3000/");
  assert.equal(normalizeUrlInput("127.0.0.1"), "http://127.0.0.1/");
  assert.equal(normalizeUrlInput("[::1]:8080"), "http://[::1]:8080/");
  assert.equal(normalizeUrlInput("ejemplo.com"), "https://ejemplo.com/");
  assert.equal(normalizeUrlInput("ejemplo.com:8080/a?b"), "https://ejemplo.com:8080/a?b");
  assert.equal(normalizeUrlInput("  HTTPS://Ejemplo.COM  "), "https://ejemplo.com/");
  assert.equal(normalizeUrlInput("app.localhost:5000/x"), "http://app.localhost:5000/x");
  assert.equal(normalizeUrlInput(""), "");
  assert.equal(normalizeUrlInput("javascript:alert(1)"), "javascript:alert(1)");
  assert.equal(normalizeUrlInput("file:///etc/passwd"), "file:///etc/passwd");
  // Normalizar no valida: lo de después sigue rechazando.
  assert.equal(problemOf(normalizeUrlInput("localhost:4573")), "javPort");
  assert.equal(problemOf(normalizeUrlInput("javascript:alert(1)")), "scheme");
});

test("webUrlMessage: copy exacto de § Experiencia", () => {
  const copy: Record<Exclude<WebUrlProblem, "escalation">, string> = {
    empty: "escribe la dirección de una página",
    invalid: "esa dirección no es válida",
    tooLong: "la dirección es demasiado larga (máx. 2048 caracteres)",
    scheme: "solo se pueden importar páginas http o https",
    credentials: "la dirección no puede llevar usuario ni contraseña",
    port: "el puerto no es válido",
    badPort: "ese puerto no se usa para páginas web",
    javPort: "esa dirección es la del propio Jav Design; abre tu web en otro puerto",
    unspecified: "usa localhost o 127.0.0.1 en lugar de 0.0.0.0",
    private:
      "esa dirección es de tu red local; Jav solo importa localhost o Internet (para permitirla, arranca Jav con JAV_WEB_IMPORT_PRIVATE=1)",
    forbidden: "esa dirección no está permitida",
  };
  for (const [problem, text] of Object.entries(copy)) assert.equal(webUrlMessage(problem as WebUrlProblem), text);
  assert.ok(webUrlMessage("escalation").length > 0);
});

test("dispositivos de D8", () => {
  assert.deepEqual(
    Object.entries(WEB_DEVICES).map(([id, d]) => [id, d.label, d.width, d.height, d.mobile, d.scale, d.userAgent]),
    [
      ["desktop", "Escritorio", 1440, 900, false, 1, "desktop"],
      ["tablet", "Tablet", 768, 1024, true, 1, "mobile"],
      ["mobile", "Móvil", 390, 844, true, 1, "mobile"],
    ],
  );
  assert.deepEqual([MIN_WEB_WIDTH, MAX_WEB_WIDTH], [320, 2560]);
  assert.ok(isWebDevice("tablet"));
  assert.ok(!isWebDevice("watch"));
  assert.ok(!isWebDevice("__proto__"));
  assert.match(webUserAgent("mobile", "131.0.6778.86"), /Chrome\/131\.0\.6778\.86 Mobile Safari/);
  // Una versión rara no mete texto en la cabecera.
  assert.doesNotMatch(webUserAgent("desktop", "1\r\nCookie: x"), /Cookie|\r|\n/);
});

test("browserTabProblem: solo literales públicos o loopback fuera de los puertos de Jav", async () => {
  const { browserTabProblem } = await import("../../../src/core/web/urlPolicy.ts");
  const ports = new Set([4573]);
  assert.equal(browserTabProblem("https://ejemplo.com/", ports), null);
  assert.equal(browserTabProblem("http://localhost:3000/", ports), null);
  assert.equal(browserTabProblem("http://169.254.169.254/", ports), "forbidden");
  assert.equal(browserTabProblem("http://[fe80::1]:8080/", ports), "forbidden");
  assert.equal(browserTabProblem("http://192.168.0.1/", ports), "forbidden");
  assert.equal(browserTabProblem("http://0.0.0.0:3000/", ports), "unspecified");
  assert.equal(browserTabProblem("http://localhost:4573/", ports), "javPort");
  assert.equal(browserTabProblem("javascript:alert(1)", ports), "scheme");
});
