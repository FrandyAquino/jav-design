import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { aboutVersion, nightlyTitle, CHANNEL_PORTS, channelFromArgs, channelIdentity, channelPaths, DESKTOP_CHANNELS, isDesktopChannel, withoutChannel } from "../../desktop/channel.ts";
import { APP_ID } from "../../desktop/platform.ts";
import { JAV_APP_PORTS, JAV_FIXED_PORTS } from "../../src/core/web/urlPolicy.ts";

const prod = channelIdentity("production");
const nightly = channelIdentity("nightly");

describe("canales de escritorio · identidad", () => {
  it("producción conserva exactamente los valores de siempre", () => {
    assert.deepEqual(prod, {
      channel: "production", productName: "Jav Design", appId: APP_ID, executableName: "jav-design", defaultPort: 4573,
      documentsFolder: "Jav Design", privateDir: null, dataDir: null, mcpServerName: "jav-design", buildDir: "build/desktop", releaseDir: "release",
      macIcon: "AppIcon.icon", pngIcon: "icon.png",
    });
  });

  it("Nightly no comparte ningún valor que identifique la instalación", () => {
    for (const key of ["productName", "appId", "executableName", "defaultPort", "documentsFolder", "mcpServerName", "buildDir", "releaseDir", "macIcon", "pngIcon"] as const) {
      assert.notEqual(nightly[key], prod[key], key);
    }
    assert.equal(nightly.productName, "Jav Design Nightly");
    assert.equal(nightly.documentsFolder, "Jav Design Nightly");
    assert.deepEqual(nightly.privateDir, [".jav-design-nightly", "private"]);
    // Ninguna carpeta de una contiene a la de la otra.
    assert.ok(!nightly.releaseDir.startsWith(`${prod.releaseDir}/`) && !nightly.buildDir.startsWith(`${prod.buildDir}/`));
  });

  it("los puertos de los dos canales son puertos de Jav en importar y capturar", () => {
    assert.deepEqual([...CHANNEL_PORTS].sort(), [...JAV_APP_PORTS].sort());
    for (const port of CHANNEL_PORTS) assert.ok(JAV_FIXED_PORTS.includes(port), String(port));
  });

  it("--channel: producción por defecto, valores cerrados y sin repetir", () => {
    assert.equal(channelFromArgs([]), "production");
    assert.equal(channelFromArgs(["--open", "--channel", "nightly"]), "nightly");
    assert.throws(() => channelFromArgs(["--channel"]));
    assert.throws(() => channelFromArgs(["--channel", "beta"]));
    assert.throws(() => channelFromArgs(["--channel", "nightly", "--channel", "production"]));
    assert.deepEqual(withoutChannel(["--open", "--channel", "nightly", "--x"]), ["--open", "--x"]);
    assert.deepEqual(DESKTOP_CHANNELS, ["production", "nightly"]);
    assert.equal(isDesktopChannel("NIGHTLY"), false);
  });
});

describe("canales de escritorio · carpetas", () => {
  const base = { home: "/Users/a", documents: "/Users/a/Documents", appData: "/Users/a/Library/Application Support" };

  it("rutas reales calculadas, distintas y sin escribir nada", () => {
    const p = channelPaths(prod, { ...base, platform: "darwin", env: {} });
    const n = channelPaths(nightly, { ...base, platform: "darwin", env: {} });
    assert.deepEqual(p, { exports: undefined, agentWorkdir: undefined, userData: "/Users/a/Library/Application Support/Jav Design", documents: "/Users/a/Documents/Jav Design", privateDir: undefined });
    assert.deepEqual(n, { exports: "/Users/a/.jav-design-nightly/exports", agentWorkdir: "/Users/a/.jav-design-nightly/agent", userData: "/Users/a/Library/Application Support/Jav Design Nightly", documents: "/Users/a/Documents/Jav Design Nightly", privateDir: "/Users/a/.jav-design-nightly/private" });
  });

  it("Windows: rutas propias por canal", () => {
    const n = channelPaths(nightly, { platform: "win32", home: "C:\\Users\\a", documents: "C:\\Users\\a\\Documents", appData: "C:\\Users\\a\\AppData\\Roaming", env: {} });
    assert.equal(n.userData, "C:\\Users\\a\\AppData\\Roaming\\Jav Design Nightly");
    assert.equal(n.privateDir, "C:\\Users\\a\\.jav-design-nightly\\private");
  });

  it("las variables de pruebas aisladas siguen mandando", () => {
    const n = channelPaths(nightly, { ...base, platform: "darwin", env: { JAV_DOCS_DIR: "/tmp/d", JAV_PRIVATE_DIR: "/tmp/p" } });
    assert.equal(n.documents, "/tmp/d");
    assert.equal(n.privateDir, "/tmp/p");
  });

  it("«Acerca de»: producción sin cambios; Nightly con canal, commit corto y fecha", () => {
    assert.equal(aboutVersion(prod, "0.1.0", { commit: "a".repeat(40), builtAt: "2026-12-29T10:00:00Z" }), "0.1.0");
    assert.equal(aboutVersion(nightly, "0.1.0", { commit: "abcdef0123456789", builtAt: "2026-12-29T10:00:00Z" }), "0.1.0 · Nightly · abcdef0 · 2026-12-29");
    assert.equal(aboutVersion(nightly, "0.1.0", { commit: "<x>", builtAt: "nunca" }), "0.1.0 · Nightly · desconocido · desconocida");
  });
});

describe("canales de escritorio · título de ventana", () => {
  it("Nightly siempre muestra su nombre", () => {
    assert.equal(nightlyTitle("Jav Design", "Jav Design Nightly"), "Jav Design Nightly");
    assert.equal(nightlyTitle("Landing — Jav Design", "Jav Design Nightly"), "Landing — Jav Design Nightly");
    assert.equal(nightlyTitle("Landing", "Jav Design Nightly"), "Landing · Jav Design Nightly");
    assert.equal(nightlyTitle("  ", "Jav Design Nightly"), "Jav Design Nightly");
    assert.equal(nightlyTitle("Jav Design Nightly", "Jav Design Nightly"), "Jav Design Nightly");
  });
});

describe("canales de escritorio · main.ts", () => {
  it("el canal sale del build, nunca del entorno, y el servidor ajeno no se reutiliza", async () => {
    const main = await readFile(new URL("../../desktop/main.ts", import.meta.url), "utf8");
    assert.match(main, /channelIdentity\(isDesktopChannel\(JAV_CHANNEL\) \? JAV_CHANNEL : "production"\)/);
    assert.doesNotMatch(main, /process\.env\.JAV_CHANNEL|process\.env\.JAV_DESKTOP_CHANNEL/);
    assert.match(main, /channel !== identity\.channel\) return "other"/);
    assert.match(main, /JAV_DESKTOP_CHANNEL: identity\.channel/);
    assert.match(main, /app\.setPath\("userData"/);
    // Exportaciones y carpeta de agentes salen del canal del paquete en el servidor y el MCP (`channelHome.ts`).
    assert.doesNotMatch(main, /JAV_EXPORT_ROOT:|JAV_AGENT_WORKDIR:/);
    const server = await readFile(new URL("../../src/server/main.ts", import.meta.url), "utf8");
    // La raíz llega a los agentes sin tocar el lanzador registrado (identidad de la conexión administrada).
    assert.match(server, /env: \{ \.\.\.sharedAgentMcp\.env, JAV_EXPORT_ROOT: exportRoot \}/);
    assert.match(server, /launch: registeredMcp/);
    const build = await readFile(new URL("../../scripts/build-desktop.ts", import.meta.url), "utf8");
    assert.match(build, /JAV_CHANNEL: JSON\.stringify\(channel\)/);
  });
});

describe("canales de escritorio · «Abrir carpeta…»", () => {
  it("protege privados, documentos, perfiles y datos de los dos canales", async () => {
    const { protectedFolders } = await import("../../desktop/channel.ts");
    const { folderProblem } = await import("../../desktop/localFolder.ts");
    const base = { platform: "darwin" as const, home: "/Users/a", documents: "/Users/a/Documents", appData: "/Users/a/Library/Application Support" };
    // Esta app es producción con carpetas de prueba: aun así quedan protegidas las de Nightly y las reales de producción.
    const forbidden = protectedFolders({ ...base, current: { userData: "/tmp/u", documents: "/tmp/d", privateDir: "/tmp/p" } });
    for (const path of [
      "/Users/a/.jav-design-nightly/private", "/Users/a/.jav-design-nightly/private/capture-profile", "/Users/a/.jav-design/private",
      "/Users/a/Documents/Jav Design", "/Users/a/Documents/Jav Design Nightly", "/Users/a/Documents/Jav Design Nightly/sub",
      "/Users/a/Library/Application Support/Jav Design", "/Users/a/Library/Application Support/Jav Design Nightly",
      "/Users/a/.jav-design-nightly/exports", "/Users/a/.jav-design-nightly/agent", "/tmp/u", "/tmp/d", "/tmp/p",
    ]) assert.ok(folderProblem(path, { home: base.home, forbidden }), path);
    assert.equal(folderProblem("/Users/a/Proyectos/web", { home: base.home, forbidden }), null);
    // También por la lista fija de la carpeta personal, aunque no se pase como prohibida.
    assert.ok(folderProblem("/Users/a/.jav-design-nightly/otra", { home: base.home, forbidden: [] }));
  });
});
