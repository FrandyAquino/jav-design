import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ancestors, javPorts, probeLiterals, SANDBOX_CHROME_NOTE, SANDBOX_EXEC, sandboxed, sandboxUsable, seatbeltProfile, toolPrefixes } from "../../../scripts/factory/sandbox.ts";

test("perfil de lista blanca: lee repo y herramientas, veta credenciales, .git, .factory y la red externa", () => {
  const profile = seatbeltProfile("/repo", { home: "/Users/ana", tmp: "/tmp", path: "/Users/ana/.local/share/mise/installs/node/24/bin:/usr/bin" });
  assert.match(profile, /\(deny file-read\* \(subpath "\/Users"\) \(subpath "\/Volumes"\)/);
  assert.match(profile, /\(remote ip "localhost:4573"\)/);
  assert.match(profile, /\(literal "\/repo\/\.git\/config"\)/);
  assert.match(seatbeltProfile("/repo", { home: "/Users/ana", tmp: "/tmp", path: "", ports: [4600] }), /\(remote ip "localhost:4600"\)/);
  assert.deepEqual(javPorts({ JAV_PORT: "4600", JAV_DEV_PORT: "x" }).sort(), [4573, 4574, 4583, 4600, 5173]);
  assert.match(profile, /\(remote ip "localhost:4583"\)/, "la app Nightly también queda vetada");
  assert.match(profile, /\(allow file-read\* .*\(subpath "\/repo"\).*\(subpath "\/Users\/ana\/\.local\/share\/mise\/installs\/node\/24"\)/);
  // Los vetos de credenciales van después de los permisos: en SBPL manda la última regla.
  assert.ok(profile.indexOf('(subpath "/Users/ana/.ssh")') > profile.indexOf("(allow file-read*"));
  assert.match(profile, /\(literal "\/Users\/ana\/\.cargo\/credentials"\)/);
  assert.match(profile, /\(deny file-write\* \(subpath "\/repo\/\.git"\) \(subpath "\/repo\/\.factory"\) \(subpath "\/repo\/node_modules"\)\)/);
  assert.match(profile, /\(deny network-outbound\)/);
  assert.match(profile, /\(literal "\/usr\/bin\/osascript"\)/);
  assert.match(profile, /\(literal "\/usr\/bin\/security"\)/);
  assert.match(profile, /\(global-name "com\.apple\.SecurityServer"\)/);
  assert.match(profile, /\(global-name "com\.apple\.dnssd\.service"\)/);
  assert.match(profile, /\(subpath "\/private\/var\/folders"\)/);
  assert.ok(!profile.includes('regex #"^/dev/tty'), "nada de /dev/tty* de otras terminales");
  assert.throws(() => seatbeltProfile('/repo"evil'));
});

test("herramientas del PATH bajo ~: el prefijo de la instalación, nunca ~ ni una carpeta genérica entera", () => {
  assert.deepEqual(toolPrefixes("/Users/ana", "/Users/ana/.bun/bin:/usr/local/bin"), ["/Users/ana/.bun/bin"]);
  assert.deepEqual(toolPrefixes("/Users/ana", "/Users/ana/bin"), ["/Users/ana/bin"]);
  assert.deepEqual(toolPrefixes("/Users/ana", "/Users/ana/.local/bin"), ["/Users/ana/.local/bin"]);
  assert.deepEqual(toolPrefixes("/Users/ana", "/Users/ana/.local/share/mise/installs/node/24/bin"), ["/Users/ana/.local/share/mise/installs/node/24"]);
});

test("de las carpetas intermedias solo se permiten metadatos (realpath), no su contenido", () => {
  assert.deepEqual(ancestors(["/Users/ana/.local/share/mise/node"], "/Users/ana").sort(), ["/Users/ana/.local", "/Users/ana/.local/share", "/Users/ana/.local/share/mise"]);
  assert.match(seatbeltProfile("/Users/ana/p/repo", { home: "/Users/ana", tmp: "/tmp", path: "" }), /\(allow file-read-metadata \(literal "\/Users\/ana\/p"\)/);
});

test("sondeos de los resolvedores: node_modules y package.json de los ancestros, solo literales y nunca de ~ entera", () => {
  assert.deepEqual(probeLiterals(["/Users/ana/p/repo"]).sort(), [
    "/Users/ana/node_modules",
    "/Users/ana/p/node_modules",
    "/Users/ana/p/package.json",
    "/Users/ana/package.json",
    "/Users/node_modules",
    "/Users/package.json",
  ]);
  const profile = seatbeltProfile("/Users/ana/p/repo", { home: "/Users/ana", tmp: "/tmp", path: "" });
  assert.match(profile, /\(allow file-read\* \(literal "\/Users\/ana\/p\/node_modules"\).*\(literal "\/Users\/ana\/node_modules"\)/);
  assert.ok(!profile.includes('(subpath "/Users/ana/node_modules")'), "el contenido del node_modules ajeno no");
  // Los vetos de credenciales siguen después de los sondeos: mandan.
  assert.ok(profile.indexOf('(subpath "/Users/ana/.ssh")') > profile.indexOf('(literal "/Users/ana/node_modules")'));
});

test("sin sandbox disponible, o pedido sin él, se declara con su motivo en vez de fingir", () => {
  const base = { root: "/r", tmp: "/tmp/c" };
  assert.match(sandboxed("npm", ["test"], { ...base, want: true, platform: "linux", available: false }).reason!, /linux/);
  assert.equal(sandboxed("npx", ["x"], { ...base, want: false, reason: "Chrome no arranca" }).reason, "Chrome no arranca");
  const mac = sandboxed("npm", ["test"], { ...base, want: true, platform: "darwin", available: true });
  assert.equal(mac.bin, SANDBOX_EXEC);
  assert.deepEqual(mac.args.slice(-2), ["npm", "test"]);
  assert.equal(mac.env?.TMPDIR, "/tmp/c");
  assert.equal(mac.env?.npm_config_cache, "/tmp/c/npm-cache");
  // Las pruebas con Chrome real se saltan con motivo dentro (Chrome no arranca) y el recibo lo dice.
  assert.equal(mac.env?.JAV_FACTORY_SANDBOX, "1");
  assert.equal(mac.note, SANDBOX_CHROME_NOTE);
  assert.equal(sandboxed("npm", ["test"], { ...base, want: false }).env, undefined);
});

// Dentro de otro sandbox (p. ej. esta suite corriendo como comprobación de la fábrica) no se puede anidar.
test("de verdad (macOS): sin escribir en ~ ni en .git/.factory, sin leer credenciales ni salir a la red", { skip: process.platform !== "darwin" || !sandboxUsable() }, () => {
  const repo = mkdtempSync(join(tmpdir(), "jav-sb-repo-"));
  const own = mkdtempSync(join(tmpdir(), "jav-sb-tmp-"));
  mkdirSync(join(repo, ".git"));
  mkdirSync(join(repo, ".factory"));
  mkdirSync(join(repo, "node_modules"));
  const outside = join(homedir(), `.jav-sb-probe-${process.pid}`);
  try {
    const run = (cmd: string, bin = "/bin/sh") => {
      const s = sandboxed(bin, bin === "/bin/sh" ? ["-c", cmd] : ["-e", cmd], { root: repo, want: true, tmp: own });
      return spawnSync(s.bin, s.args, { cwd: repo, encoding: "utf8", env: { ...process.env, ...s.env } });
    };
    assert.notEqual(run(`echo x > ${JSON.stringify(outside)}`).status, 0);
    assert.ok(!existsSync(outside));
    assert.equal(run("echo x > dentro.txt").status, 0);
    assert.notEqual(run("echo x > .git/hook").status, 0);
    assert.notEqual(run("echo x > .factory/evento").status, 0);
    assert.notEqual(run("echo x > node_modules/veneno.js").status, 0);
    assert.notEqual(run("ls .factory").status, 0);
    assert.equal(run('echo x > "$TMPDIR/propio"').status, 0);
    if (existsSync(join(homedir(), ".ssh"))) assert.notEqual(run("ls ~/.ssh").status, 0);
    if (existsSync(join(homedir(), "Library", "Keychains"))) assert.notEqual(run("ls ~/Library/Keychains").status, 0);
    assert.notEqual(run("/usr/bin/open https://example.com").status, 0);
    // Llavero: ni el binario security (comando inofensivo: no imprime secretos aunque fallara el veto).
    assert.notEqual(run("/usr/bin/security list-keychains").status, 0);
    // Temporales ajenos, no; el propio, sí.
    assert.notEqual(run("ls /private/var/folders").status, 0);
    // node_modules de un ancestro: se ve el listado (los resolvedores lo sondean), nunca lo que hay dentro.
    const nested = join(repo, "dentro");
    mkdirSync(join(repo, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(repo, "node_modules", "pkg", "index.js"), "secreto");
    mkdirSync(nested);
    const runIn = (cmd: string) => {
      const s = sandboxed("/bin/sh", ["-c", cmd], { root: nested, want: true, tmp: own });
      return spawnSync(s.bin, s.args, { cwd: nested, encoding: "utf8", env: { ...process.env, ...s.env } });
    };
    assert.equal(runIn("ls ../node_modules").status, 0);
    assert.notEqual(runIn("cat ../node_modules/pkg/index.js").status, 0);
    assert.notEqual(runIn("ls ..").status, 0);
    const dns = run('require("dns").lookup("example.com", (e) => console.log(e ? "DNS-BLOQUEADO" : "DNS-SALIO"))', process.execPath);
    assert.match(dns.stdout, /DNS-BLOQUEADO/);
    const net = run('fetch("https://example.com").then(() => console.log("SALIO")).catch(() => console.log("BLOQUEADA"))', process.execPath);
    assert.match(net.stdout, /BLOQUEADA/);
    const local = run('require("http").createServer((q, r) => r.end("ok")).listen(0, function () { fetch(`http://localhost:${this.address().port}`).then((r) => r.text()).then((t) => { console.log("LOCAL-" + t); process.exit(0); }); })', process.execPath);
    assert.match(local.stdout, /LOCAL-ok/);
    // Otros intérpretes tampoco salen (la red se veta por perfil, no por lista de binarios).
    if (existsSync("/usr/bin/python3")) {
      const py = run('/usr/bin/python3 -c "import socket; socket.create_connection((\'1.1.1.1\', 53), 3); print(\'SALIO\')" 2>/dev/null || echo BLOQUEADA');
      assert.match(py.stdout, /BLOQUEADA/);
    }
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(own, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});

test("ninguna regla sin filtros: con el repo en /repo y sin ancestros no sale un (allow file-read* ) que lo abra todo", () => {
  for (const tools of ["", "/usr/bin"]) {
    const profile = seatbeltProfile("/repo", { home: "/Users/ana", tmp: "/tmp", path: tools });
    for (const line of profile.split("\n").filter((l) => l !== "(allow default)")) assert.doesNotMatch(line, /^\(allow [\w*-]+\s*\)$/, line);
    assert.doesNotMatch(profile, /\(allow file-read\*\s*\)/);
  }
});
