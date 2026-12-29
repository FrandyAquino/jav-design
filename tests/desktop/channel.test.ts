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
      documentsFolder: "Jav Design", privateDir: null, mcpServerName: "jav-design", buildDir: "build/desktop", releaseDir: "release",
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
    assert.deepEqual(p, { userData: "/Users/a/Library/Application Support/Jav Design", documents: "/Users/a/Documents/Jav Design", privateDir: undefined });
    assert.deepEqual(n, { userData: "/Users/a/Library/Application Support/Jav Design Nightly", documents: "/Users/a/Documents/Jav Design Nightly", privateDir: "/Users/a/.jav-design-nightly/private" });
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
    const build = await readFile(new URL("../../scripts/build-desktop.ts", import.meta.url), "utf8");
    assert.match(build, /JAV_CHANNEL: JSON\.stringify\(channel\)/);
  });
});
