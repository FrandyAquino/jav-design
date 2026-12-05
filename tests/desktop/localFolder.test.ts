import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  FOLDER_PROBLEM_TEXT,
  LOCAL_SCHEME,
  MAX_LOCAL_FILE,
  SENSITIVE_HOME_DIRS,
  checkFolder,
  contentTypeFor,
  folderProblem,
  localResponse,
  parseLocalPath,
  readLocalFile,
  registerLocalFolder,
  resolveLocalPath,
  type LocalFolderSession,
  type LocalRequest,
} from "../../desktop/localFolder.ts";

const WIN = process.platform === "win32";
const NO_FIFO = WIN ? "mkfifo no existe en Windows" : false;
const TOKEN = "a".repeat(48);

let base = "";
let root = "";
let outside = "";

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "jav-localfolder-")));
  root = join(base, "site");
  outside = join(base, "fuera");
  await mkdir(join(root, "css"), { recursive: true });
  await mkdir(join(root, "con-index"), { recursive: true });
  await mkdir(join(root, "vacia"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(root, "index.html"), "<!doctype html><title>hola</title><img src='jav-local://x/../secreto.txt'>");
  await writeFile(join(root, "css", "app.css"), "body{}");
  await writeFile(join(root, "con-index", "index.html"), "<p>dentro</p>");
  await writeFile(join(root, "datos.bin"), "x");
  await writeFile(join(outside, "secreto.txt"), "SECRETO");
  await writeFile(join(base, "secreto.txt"), "SECRETO");
  if (!WIN) {
    await symlink(join(outside, "secreto.txt"), join(root, "fuga.txt"));
    await symlink(join(root, "index.html"), join(root, "alias.html"));
    await symlink(outside, join(root, "dir-fuga"));
    await symlink(join(root, "css"), join(root, "css-alias"));
  }
});

after(async () => {
  if (base) await rm(base, { recursive: true, force: true });
});

const get = (path: string, method = "GET"): LocalRequest => ({ url: `${LOCAL_SCHEME}://${TOKEN}${path}`, method });

test("parseLocalPath: decodifica una vez y rechaza escapes", () => {
  assert.deepEqual(parseLocalPath("/index.html"), ["index.html"]);
  assert.deepEqual(parseLocalPath("/css/app%20x.css"), ["css", "app x.css"]);
  // Doble codificación: se decodifica una sola vez y queda como nombre literal.
  assert.deepEqual(parseLocalPath("/%252e%252e/x"), ["%2e%2e", "x"]);
  for (const bad of [
    "/../x", "/%2e%2e/x", "/%2E%2E/x", "/./x", "/a/%2e/x", "/a%2fb", "/a%2Fb", "/a%5cb", "/a\\b", "/a%00b",
    "//etc/passwd", "/", "/css/", "", "x", "/%zz", "/a//b",
  ]) {
    assert.equal(parseLocalPath(bad), null, bad);
  }
  assert.equal(parseLocalPath("/C:/x", "win32"), null);
  assert.equal(parseLocalPath("/a:stream", "win32"), null);
  assert.equal(parseLocalPath("/" + "a".repeat(5000)), null);
});

test("resolveLocalPath: archivos regulares dentro de la carpeta", async () => {
  const ok = await resolveLocalPath(root, "/index.html");
  assert.equal(ok?.path, join(root, "index.html"));
  assert.equal((await resolveLocalPath(root, "/css/app.css"))?.path, join(root, "css", "app.css"));
});

test("resolveLocalPath: ../, %2e%2e/ y rutas absolutas → rechazo", async () => {
  for (const p of ["/../secreto.txt", "/%2e%2e/secreto.txt", "/css/../../secreto.txt", "/%2fetc%2fpasswd", "//etc/passwd"]) {
    assert.equal(await resolveLocalPath(root, p), null, p);
  }
});

test("resolveLocalPath: enlaces simbólicos, también dentro de la carpeta → rechazo", { skip: WIN ? "symlink exige privilegios en Windows" : false }, async () => {
  assert.equal(await resolveLocalPath(root, "/fuga.txt"), null, "enlace que sale");
  assert.equal(await resolveLocalPath(root, "/alias.html"), null, "enlace dentro hacia otro archivo de dentro");
  assert.equal(await resolveLocalPath(root, "/dir-fuga/secreto.txt"), null, "directorio enlazado que sale");
  assert.equal(await resolveLocalPath(root, "/css-alias/app.css"), null, "directorio enlazado dentro");
});

test("resolveLocalPath: FIFO → rechazo sin bloquear", { skip: NO_FIFO }, async () => {
  const fifo = join(root, "tubo.html");
  execFileSync("mkfifo", [fifo]);
  try {
    assert.equal(await resolveLocalPath(root, "/tubo.html"), null);
    const res = await localResponse(root, TOKEN, get("/tubo.html"));
    assert.equal(res.status, 404);
  } finally {
    await rm(fifo, { force: true });
  }
});

test("tamaño: 50 MB exactos sirven; 50 MB + 1 → rechazo", async () => {
  const big = join(root, "grande.bin");
  await writeFile(big, "");
  try {
    await truncate(big, MAX_LOCAL_FILE);
    const head = await localResponse(root, TOKEN, get("/grande.bin", "HEAD"));
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(MAX_LOCAL_FILE));
    await truncate(big, MAX_LOCAL_FILE + 1);
    assert.equal(await resolveLocalPath(root, "/grande.bin"), null);
    assert.equal((await localResponse(root, TOKEN, get("/grande.bin"))).status, 404);
  } finally {
    await rm(big, { force: true });
  }
});

test("sin listado: directorios → 404 (con o sin index.html); index.html explícito sí", async () => {
  for (const p of ["/", "/vacia", "/vacia/", "/con-index", "/con-index/", "/css"]) {
    const res = await localResponse(root, TOKEN, get(p));
    assert.equal(res.status, 404, p);
    assert.equal(await res.text(), "", p);
  }
  const res = await localResponse(root, TOKEN, get("/con-index/index.html"));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "<p>dentro</p>");
});

test("respuesta: tipo de lista blanca, nosniff y sin cabeceras de CORS", async () => {
  const res = await localResponse(root, TOKEN, get("/index.html"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  for (const [name] of res.headers) assert.ok(!name.startsWith("access-control-"), name);
  assert.match(await res.text(), /<title>hola<\/title>/);
  const bin = await localResponse(root, TOKEN, get("/datos.bin"));
  assert.equal(bin.headers.get("content-type"), "application/octet-stream");
  assert.equal(contentTypeFor("x.CSS"), "text/css; charset=utf-8");
  assert.equal(contentTypeFor("x.exe"), "application/octet-stream");
});

test("HTML local que pide jav-local://<token>/../x → 404 (también con %2e%2e, otro token u otro método)", async () => {
  for (const url of [
    `${LOCAL_SCHEME}://${TOKEN}/../secreto.txt`,
    `${LOCAL_SCHEME}://${TOKEN}/%2e%2e/secreto.txt`,
    `${LOCAL_SCHEME}://${TOKEN}/css/..%2f..%2fsecreto.txt`,
    `${LOCAL_SCHEME}://${"b".repeat(48)}/index.html`,
    `${LOCAL_SCHEME}://user:pw@${TOKEN}/index.html`,
    `${LOCAL_SCHEME}://${TOKEN}:99/index.html`,
    `file://${TOKEN}/index.html`,
    "no es una url",
  ]) {
    const res = await localResponse(root, TOKEN, { url, method: "GET" });
    assert.equal(res.status, 404, url);
    assert.ok(!(await res.text()).includes("SECRETO"), url);
  }
  assert.equal((await localResponse(root, TOKEN, get("/index.html", "POST"))).status, 405);
});

test("folderProblem: raíz, personal, ancestros y carpetas con datos privados → rechazo", () => {
  const home = "/Users/ana";
  const limits = {
    home,
    forbidden: ["/Users/ana/.jav-design/private", "/Users/ana/Documentos Jav", "/Users/ana/.jav-design/capture-profile"],
    caseInsensitive: false,
  };
  for (const bad of [
    "/", "/Users", "/Volumes", "/tmp", home, "/Users/ana/", "/Users/ana/.jav-design", "/Users/ana/.jav-design/private",
    "/Users/ana/.jav-design/private/sub", "/Users/ana/Documentos Jav", "/Users/ana/.jav-design/capture-profile/Default",
    "relativa/x", "",
  ]) {
    assert.equal(folderProblem(bad, limits), FOLDER_PROBLEM_TEXT, bad);
  }
  assert.equal(folderProblem("/Users/ana/proyectos/web", limits), null);
  assert.equal(folderProblem("/Users/ana/Documentos Jav-otra", limits), null, "prefijo de nombre no es contención");
  // Insensible a mayúsculas (macOS/Windows por defecto).
  assert.equal(folderProblem("/users/ANA", { ...limits, caseInsensitive: true }), FOLDER_PROBLEM_TEXT);
  assert.equal(folderProblem("/Users/ana/.JAV-DESIGN", { ...limits, caseInsensitive: true }), FOLDER_PROBLEM_TEXT);
});

test("checkFolder con carpetas reales: privada, documentos, perfil y personal temporales", async () => {
  const fakeHome = join(base, "home");
  const priv = join(fakeHome, "app", "private");
  const docs = join(base, "docs");
  const profile = join(base, "perfiles", "captura");
  await mkdir(priv, { recursive: true });
  await mkdir(docs, { recursive: true });
  await mkdir(join(fakeHome, "proyectos", "web"), { recursive: true });
  const limits = { home: fakeHome, forbidden: [priv, docs, profile] };
  for (const bad of [base, fakeHome, join(fakeHome, "app"), priv, docs, join(base, "perfiles"), "/", join(base, "no-existe")]) {
    const r = await checkFolder(bad, limits);
    assert.equal(r.ok, false, bad);
    if (!r.ok) assert.equal(r.problem, FOLDER_PROBLEM_TEXT);
  }
  // El perfil aún no existe: su ancestro existente se resuelve y la carpeta que lo contendría se rechaza.
  assert.equal((await checkFolder(join(base, "perfiles"), limits)).ok, false);
  const good = await checkFolder(join(fakeHome, "proyectos", "web"), limits);
  assert.deepEqual(good, { ok: true, real: join(fakeHome, "proyectos", "web") });
  // Un archivo no es una carpeta.
  assert.equal((await checkFolder(join(root, "index.html"), { home: fakeHome, forbidden: [] })).ok, false);
});

test("registerLocalFolder: token aleatorio por carpeta, un manejador y sustitución limpia", async () => {
  const handlers = new Map<string, (r: LocalRequest) => Response | Promise<Response>>();
  let handles = 0;
  const session: LocalFolderSession = {
    protocol: {
      handle(scheme, handler) {
        if (handlers.has(scheme)) throw new Error("ya registrado");
        handles++;
        handlers.set(scheme, handler);
      },
      unhandle(scheme) {
        handlers.delete(scheme);
      },
      isProtocolHandled(scheme) {
        return handlers.has(scheme);
      },
    },
  };
  const a = await registerLocalFolder(session, root);
  assert.match(a.token, /^[0-9a-f]{48}$/);
  assert.equal(a.baseUrl, `jav-local://${a.token}/`);
  const call = (url: string) => Promise.resolve(handlers.get(LOCAL_SCHEME)!({ url, method: "GET" }));
  assert.equal((await call(`${a.baseUrl}index.html`)).status, 200);

  const b = await registerLocalFolder(session, join(root, "con-index"));
  assert.notEqual(a.token, b.token);
  assert.equal(handles, 2);
  assert.equal((await call(`${a.baseUrl}index.html`)).status, 404, "el token anterior deja de valer");
  assert.equal((await call(`${b.baseUrl}index.html`)).status, 200);
  a.close();
  assert.ok(session.protocol.isProtocolHandled(LOCAL_SCHEME), "cerrar la antigua no quita la nueva");
  b.close();
  assert.equal(session.protocol.isProtocolHandled(LOCAL_SCHEME), false);
  await assert.rejects(registerLocalFolder(session, join(root, "index.html")));
});

// ── Revisión de la ola 4A ──────────────────────────────────────────────────────────────────────────────────────

test("lstat → fstat: si el archivo cambia entre resolveLocalPath y la lectura (dev/ino), rechazo", async () => {
  const path = join(root, "cambia.html");
  const other = join(root, "cambia.tmp");
  await writeFile(path, "ORIGINAL");
  try {
    const ref = await resolveLocalPath(root, "/cambia.html");
    assert.ok(ref);
    assert.equal(new TextDecoder().decode((await readLocalFile(ref))!), "ORIGINAL", "sin cambios se lee");
    // Otro archivo (otro inodo) ocupa el nombre después de resolverlo.
    await writeFile(other, "SUSTITUTO");
    await rename(other, path);
    assert.equal(await readLocalFile(ref), null);
    // Borrado entre medias: tampoco se lee nada.
    await rm(path);
    assert.equal(await readLocalFile(ref), null);
  } finally {
    await rm(path, { force: true });
    await rm(other, { force: true });
  }
});

test("enlace duro (nlink > 1) hacia un archivo de fuera → 404, y también el original", { skip: WIN ? "enlaces duros con semántica distinta en Windows" : false }, async () => {
  const outsideFile = join(outside, "duro-secreto.txt");
  const inside = join(root, "duro.txt");
  await writeFile(outsideFile, "SECRETO-DURO");
  await link(outsideFile, inside);
  try {
    assert.equal(await resolveLocalPath(root, "/duro.txt"), null);
    const res = await localResponse(root, TOKEN, get("/duro.txt"));
    assert.equal(res.status, 404);
    assert.equal(await res.text(), "");
    // Un archivo de un solo nombre al que se añade un enlace después de resolverlo tampoco se lee.
    const solo = join(root, "solo.txt");
    await writeFile(solo, "x");
    try {
      const ref = await resolveLocalPath(root, "/solo.txt");
      assert.ok(ref);
      await link(solo, join(outside, "otro-nombre.txt"));
      assert.equal(await readLocalFile(ref), null);
    } finally {
      await rm(solo, { force: true });
      await rm(join(outside, "otro-nombre.txt"), { force: true });
    }
  } finally {
    await rm(inside, { force: true });
    await rm(outsideFile, { force: true });
  }
});

test("mayúsculas distintas en la ruta → 404 (falla cerrado en discos insensibles como el de macOS)", async () => {
  // En macOS (APFS insensible) `lstat` encuentra INDEX.html pero `realpath` devuelve `index.html`; en un disco
  // sensible ni siquiera existe. En ambos casos, 404.
  for (const p of ["/INDEX.html", "/Index.HTML", "/CSS/app.css", "/css/APP.css"]) {
    assert.equal(await resolveLocalPath(root, p), null, p);
    assert.equal((await localResponse(root, TOKEN, get(p))).status, 404, p);
  }
  assert.equal((await localResponse(root, TOKEN, get("/index.html"))).status, 200, "el nombre exacto sí");
  assert.match(await readFile(join(root, "index.html"), "utf8"), /hola/);
});

test("folderProblem: subcarpetas sensibles de la personal y sus descendientes → rechazo", () => {
  const home = "/Users/ana";
  const limits = { home, forbidden: ["/srv/jav-private"], caseInsensitive: false };
  for (const rel of SENSITIVE_HOME_DIRS) {
    assert.equal(folderProblem(join(home, rel), limits), FOLDER_PROBLEM_TEXT, rel);
    assert.equal(folderProblem(join(home, rel, "sub", "dir"), limits), FOLDER_PROBLEM_TEXT, `${rel}/sub/dir`);
  }
  for (const bad of [
    "/Users/ana/.ssh", "/Users/ana/.aws/sso", "/Users/ana/.gnupg", "/Users/ana/.config/gh", "/Users/ana/.kube",
    "/Users/ana/.docker", "/Users/ana/.claude/projects", "/Users/ana/.codex", "/Users/ana/Library/Keychains",
    "/Users/ana/Library/Cookies", "/Users/ana/Library/Application Support/Google/Chrome",
    "/Users/ana/.jav-design/private/capture-profile",
    // JAV_PRIVATE_DIR fuera de la personal: llega en `forbidden`.
    "/srv/jav-private", "/srv/jav-private/assets",
  ]) {
    assert.equal(folderProblem(bad, limits), FOLDER_PROBLEM_TEXT, bad);
  }
  for (const ok of ["/Users/ana/.sshx", "/Users/ana/Library/Application Supports", "/Users/ana/Library/Developer/web", "/Users/ana/sitio/.config-demo", "/srv/web"]) {
    assert.equal(folderProblem(ok, limits), null, ok);
  }
  // Insensible a mayúsculas: ~/library/application support también se rechaza.
  assert.equal(folderProblem("/Users/ana/library/APPLICATION SUPPORT/x", { ...limits, caseInsensitive: true }), FOLDER_PROBLEM_TEXT);
  assert.equal(folderProblem("/Users/ana/.SSH", { ...limits, caseInsensitive: true }), FOLDER_PROBLEM_TEXT);
});

test("checkFolder: subcarpeta sensible real de la personal → rechazo", async () => {
  const fakeHome = join(base, "home-sensible");
  await mkdir(join(fakeHome, ".ssh", "claves"), { recursive: true });
  await mkdir(join(fakeHome, "Library", "Application Support", "App"), { recursive: true });
  await mkdir(join(fakeHome, "web"), { recursive: true });
  const limits = { home: fakeHome, forbidden: [] };
  assert.equal((await checkFolder(join(fakeHome, ".ssh", "claves"), limits)).ok, false);
  assert.equal((await checkFolder(join(fakeHome, "Library", "Application Support", "App"), limits)).ok, false);
  assert.equal((await checkFolder(join(fakeHome, "web"), limits)).ok, true);
});

test("folderProblem: correo, mensajes, Safari, contenedores y credenciales de nubes y gestores → rechazo (revisión de la parte 1)", () => {
  const home = "/Users/ana";
  const limits = { home, forbidden: [], caseInsensitive: false };
  const added = [
    join("Library", "Mail"), join("Library", "Messages"), join("Library", "Safari"), join("Library", "Containers"),
    join("Library", "Group Containers"), ".gcloud", ".azure", ".password-store", ".local",
  ];
  for (const rel of added) {
    assert.ok(SENSITIVE_HOME_DIRS.includes(rel), `${rel} está en la lista`);
    assert.equal(folderProblem(join(home, rel), limits), FOLDER_PROBLEM_TEXT, rel);
    assert.equal(folderProblem(join(home, rel, "sub"), limits), FOLDER_PROBLEM_TEXT, `${rel}/sub`);
  }
  for (const bad of [
    "/Users/ana/Library/Mail/V10", "/Users/ana/Library/Messages/Attachments", "/Users/ana/Library/Safari",
    "/Users/ana/Library/Containers/com.apple.mail/Data", "/Users/ana/Library/Group Containers/group.com.apple.notes",
    "/Users/ana/.gcloud/legacy_credentials", "/Users/ana/.azure", "/Users/ana/.password-store/web",
    "/Users/ana/.local/share/keyrings",
  ]) {
    assert.equal(folderProblem(bad, limits), FOLDER_PROBLEM_TEXT, bad);
  }
  // Nombres parecidos que no son esas carpetas siguen valiendo.
  for (const ok of ["/Users/ana/Library/Mailbox-web", "/Users/ana/.localsite", "/Users/ana/sitio/.local-demo", "/Users/ana/web/.azure-demo"]) {
    assert.equal(folderProblem(ok, limits), null, ok);
  }
});
