import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { localDocumentId, readJavFile } from "../../desktop/files.ts";
import { menuTemplate, type MenuActions } from "../../desktop/menu.ts";
import { classifyUrl, safeDownloadName } from "../../desktop/navigation.ts";
import {
  documentsDir,
  filesFromSecondInstance,
  javPathFromArg,
  javPathsFromArgv,
  mergeSearchPath,
  posixShell,
  revealFolderLabel,
  secondInstanceData,
  wantsShellPath,
} from "../../desktop/platform.ts";

describe("archivos .jav en los argumentos", () => {
  it("Windows: primer arranque por la asociación del instalador (`app.exe \"%1\"`)", () => {
    const argv = ["C:\\Program Files\\Jav Design\\Jav Design.exe", "C:\\Users\\a\\Desktop\\Plan.JAV"];
    assert.deepEqual(javPathsFromArgv(argv, "C:\\Windows\\System32", "win32"), ["C:\\Users\\a\\Desktop\\Plan.JAV"]);
    // Relativa → contra la carpeta de trabajo; interruptores de Chromium fuera; sin duplicados (sin mayúsculas).
    const more = ["Jav Design.exe", "--original-process-start-time=1", "doc.jav", "C:\\w\\DOC.jav", "--allow-file-access-from-files", "x.txt"];
    assert.deepEqual(javPathsFromArgv(more, "C:\\w", "win32"), ["C:\\w\\doc.jav"]);
    // UNC: nunca a la red.
    assert.equal(javPathFromArg("\\\\server\\share\\a.jav", "C:\\", "win32"), null);
    assert.equal(javPathFromArg("file://server/share/a.jav", "C:\\", "win32"), null);
    assert.equal(javPathFromArg("file:///C:/Users/a/b%20c.jav", "C:\\", "win32"), "C:\\Users\\a\\b c.jav");
  });

  it("Linux: rutas y URLs file:// de `Exec=jav-design %U`; otros esquemas no", () => {
    const argv = ["/opt/Jav Design/jav-design", "file:///home/a/Mis%20docs/x.jav", "rel/y.jav", "https://e.com/z.jav", "jav://x.jav", "-x.jav"];
    assert.deepEqual(javPathsFromArgv(argv, "/home/a", "linux"), ["/home/a/Mis docs/x.jav", "/home/a/rel/y.jav"]);
    assert.equal(javPathFromArg("file://localhost/home/a/x.jav", "/", "linux"), "/home/a/x.jav");
    assert.equal(javPathFromArg("/a/b\0.jav", "/", "linux"), null);
    assert.equal(javPathFromArg("x".repeat(5000) + ".jav", "/", "linux"), null);
  });

  it("macOS en desarrollo: `electron .` no confunde la carpeta de la app con un documento", () => {
    assert.deepEqual(javPathsFromArgv(["/x/Electron", ".", "--inspect"], "/repo", "darwin"), []);
    assert.deepEqual(javPathsFromArgv(["/x/Electron", ".", "a.jav"], "/repo", "darwin"), ["/repo/a.jav"]);
  });

  it("segunda instancia: additionalData validado; sin él, argv resuelto contra su carpeta", () => {
    const data = secondInstanceData(["app", "a.jav"], "/home/u", "linux");
    assert.deepEqual(data, { files: ["/home/u/a.jav"] });
    assert.deepEqual(filesFromSecondInstance(["reordered", "--flag"], "/elsewhere", data, "linux"), ["/home/u/a.jav"]);
    // Datos manipulados: rutas relativas, sin .jav, no normalizadas o no texto se descartan.
    const bad = { files: ["rel.jav", "/a/b.txt", "/a/../b.jav", 7, "/ok.jav"] };
    assert.deepEqual(filesFromSecondInstance([], "/", bad, "linux"), ["/ok.jav"]);
    assert.deepEqual(filesFromSecondInstance(["app", "b.jav"], "C:\\w", null, "win32"), ["C:\\w\\b.jav"]);
    assert.equal(filesFromSecondInstance([], "/", { files: Array.from({ length: 50 }, (_, i) => `/d/${i}.jav`) }, "linux").length, 20);
  });
});

describe("entorno por plataforma", () => {
  it("PATH de la shell solo en la app de macOS y Linux; shells conocidas", () => {
    assert.equal(wantsShellPath("darwin", true), true);
    assert.equal(wantsShellPath("linux", true), true);
    assert.equal(wantsShellPath("win32", true), false);
    assert.equal(wantsShellPath("darwin", false), false);
    assert.equal(posixShell("/usr/bin/fish", "linux"), "/bin/sh");
    assert.equal(posixShell(undefined, "darwin"), "/bin/zsh");
    assert.equal(posixShell("/bin/bash", "linux"), "/bin/bash");
    assert.equal(posixShell("bash", "linux"), "/bin/sh");
  });

  it("unir PATH con el separador de cada sistema, sin relativas ni repetidos", () => {
    assert.equal(mergeSearchPath("darwin", "/a:/b:.", "/b:/c", "/Users/u"), "/a:/b:/c:/opt/homebrew/bin:/usr/local/bin");
    assert.equal(mergeSearchPath("linux", "", "/usr/bin", "/home/u"), "/usr/bin:/home/u/.local/bin:/usr/local/bin");
    assert.equal(mergeSearchPath("win32", "", "C:\\a;rel;C:\\b;C:\\a", "C:\\Users\\u"), "C:\\a;C:\\b");
  });

  it("carpeta de documentos: la del sistema (no homedir/Documents)", () => {
    const base = { dev: false, repo: "/repo" };
    assert.equal(documentsDir({ ...base, documents: "C:\\Users\\a\\OneDrive\\Documentos", platform: "win32" }), "C:\\Users\\a\\OneDrive\\Documentos\\Jav Design");
    assert.equal(documentsDir({ ...base, documents: "/home/a/Documentos", platform: "linux" }), "/home/a/Documentos/Jav Design");
    assert.equal(documentsDir({ ...base, dev: true, documents: "/x", platform: "darwin" }), "/repo/documents");
    assert.equal(documentsDir({ ...base, env: "/tmp/d", documents: "/x", platform: "darwin" }), "/tmp/d");
  });
});

describe("menú por plataforma", () => {
  const noop = () => {};
  const actions: MenuActions = { newDocument: noop, open: noop, importWeb: noop, revealDocuments: noop, exportReact: noop, exportHtml: noop, undo: noop, redo: noop, closeTab: noop };
  const roles = (t: ReturnType<typeof menuTemplate>): string[] =>
    t.flatMap((m) => [m.role ?? "", ...(Array.isArray(m.submenu) ? m.submenu.map((i) => String(i.role ?? i.label ?? "")) : [])]);

  it("ofrece importar desde desarrollo solo con la carpeta disponible", () => {
    const item = "Importar desde desarrollo…";
    assert.ok(!roles(menuTemplate("darwin", false, actions)).includes(item));
    assert.ok(roles(menuTemplate("darwin", false, { ...actions, importFromDevelopment: noop })).includes(item));
  });

  it("macOS conserva el menú de la app; Windows/Linux sin roles solo de macOS y con Salir en Archivo", () => {
    const mac = menuTemplate("darwin", false, actions);
    assert.equal(mac[0]!.label, "Jav Design");
    assert.ok(roles(mac).includes("hideOthers"));
    assert.ok(roles(mac).includes("Mostrar documentos en el Finder"));
    for (const p of ["win32", "linux"] as const) {
      const t = menuTemplate(p, false, actions);
      const r = roles(t);
      assert.ok(!r.includes("hide") && !r.includes("hideOthers") && !r.includes("unhide") && !r.includes("windowMenu"), p);
      assert.equal(t[0]!.label, "Archivo");
      assert.ok(r.includes("quit"));
      assert.ok(!r.includes("toggleDevTools"));
    }
    assert.equal(revealFolderLabel("win32"), "Mostrar documentos en el Explorador");
    assert.ok(roles(menuTemplate("linux", true, actions)).includes("toggleDevTools"));
  });
});

describe("navegación y snapshots", () => {
  const O = "http://127.0.0.1:4573";
  const T = "a".repeat(43);

  it("solo /s/<token> propio abre ventana; /download descarga; nada más local", () => {
    assert.deepEqual(classifyUrl(`${O}/`, O), { kind: "editor" });
    assert.deepEqual(classifyUrl(`${O}/?doc=1`, O), { kind: "editor" });
    assert.deepEqual(classifyUrl(`${O}/s/${T}`, O), { kind: "snapshot", token: T });
    assert.deepEqual(classifyUrl(`${O}/s/${T}/download`, O), { kind: "snapshot-download", token: T });
    for (const bad of [`${O}/s/${T}?x=1`, `${O}/s/${T}#f`, `${O}/s/${T}/`, `${O}/S/${T}`, `${O}/s/short`, `${O}/s/%2e%2e/api/rpc`, `${O}/s`, `${O}/s/${T}/download/x`]) {
      assert.equal(classifyUrl(bad, O).kind, "deny", bad);
    }
    // Otro puerto o host local: nunca, ni como snapshot.
    assert.equal(classifyUrl(`http://127.0.0.1:9999/s/${T}`, O).kind, "deny");
    assert.equal(classifyUrl(`http://localhost:4573/s/${T}`, O).kind, "deny");
    assert.equal(classifyUrl("file:///etc/passwd", O).kind, "deny");
    assert.equal(classifyUrl("javascript:alert(1)", O).kind, "deny");
    assert.equal(classifyUrl("https://example.com/", O).kind, "external");
    assert.equal(classifyUrl("http://example.com/", O).kind, "deny");
  });

  it("nombres de descarga seguros en las tres plataformas", () => {
    assert.equal(safeDownloadName("Mi diseño.html"), "Mi diseño.html");
    assert.equal(safeDownloadName("../../evil.html"), "evil.html");
    assert.equal(safeDownloadName("..\\..\\a:b?.html"), "a_b_.html");
    assert.equal(safeDownloadName("CON.html"), "snapshot.html");
    assert.equal(safeDownloadName(""), "snapshot.html");
  });
});

describe("leer un .jav entregado por el sistema", () => {
  it("reabre el proyecto local por id sin confundirlo con copias de otro espacio", async () => {
    const root = await mkdtemp(join(tmpdir(), "jav-reopen-"));
    try {
      const dir = join(root, "projects");
      await mkdir(dir);
      for (const path of [join(dir, "demo-2.jav"), join(root, "demo-2.jav"), join(dir, "Mi boceto.jav")]) {
        await writeFile(path, "{}");
      }
      assert.equal(await localDocumentId(join(dir, "demo-2.jav"), dir), "demo-2");
      const upper = join(dir, "DEMO-2.JAV");
      try {
        await writeFile(upper, "otra copia", { flag: "wx" });
        assert.equal(await localDocumentId(upper, dir), null);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        assert.equal(await localDocumentId(upper, dir), "demo-2");
      }
      assert.equal(await localDocumentId(join(root, "demo-2.jav"), dir), null);
      assert.equal(await localDocumentId(join(dir, "Mi boceto.jav"), dir), null);
      await symlink(join(root, "demo-2.jav"), join(dir, "link.jav"));
      await assert.rejects(localDocumentId(join(dir, "link.jav"), dir), /no es un archivo/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("regular sí; enlace, carpeta, extensión ajena y > 20 MB no", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jav-desktop-"));
    try {
      await writeFile(join(dir, "a.JAV"), '{"ok":true}');
      await symlink(join(dir, "a.JAV"), join(dir, "link.jav"));
      await mkdir(join(dir, "folder.jav"));
      await writeFile(join(dir, "a.txt"), "x");
      await writeFile(join(dir, "big.jav"), Buffer.alloc(20 * 1024 * 1024 + 1));
      assert.equal(await readJavFile(join(dir, "a.JAV")), '{"ok":true}');
      await assert.rejects(readJavFile(join(dir, "link.jav")), /no es un archivo/);
      await assert.rejects(readJavFile(join(dir, "folder.jav")), /no es un archivo/);
      await assert.rejects(readJavFile(join(dir, "a.txt")), /no es un archivo/);
      await assert.rejects(readJavFile(join(dir, "big.jav")), /demasiado grande/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
