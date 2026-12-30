import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { APP_ID, JAV_MIME } from "../../desktop/platform.ts";
import { DESKTOP_MATRIX, desktopBuilderConfig, unpackedDir } from "../../scripts/desktop-config.ts";

const require = createRequire(import.meta.url);
const { validateConfiguration } = require("app-builder-lib/out/util/config/config.js") as {
  validateConfiguration: (config: unknown, logger: { add: () => void }) => Promise<void>;
};
const logger = { add: () => {} };

describe("configuración de electron-builder", () => {
  it("valida contra el esquema de la versión instalada (26.17) y rechaza claves inventadas", async () => {
    assert.equal(require("electron-builder/package.json").version, "26.17.0");
    await validateConfiguration(desktopBuilderConfig(), logger);
    await assert.rejects(validateConfiguration({ ...desktopBuilderConfig(), win: { target: "nsis", inventada: true } }, logger));
  });

  it("tres sistemas, ARM conservado, asociación y fusibles", () => {
    const c = desktopBuilderConfig();
    assert.equal(c.appId, APP_ID);
    assert.deepEqual(c.mac.target, [{ target: "dir", arch: ["arm64"] }]);
    assert.equal(c.mac.identity, null);
    assert.ok(c.win.target.some((t) => t.target === "nsis" && t.arch.includes("x64")));
    assert.ok(c.linux.target.some((t) => t.target === "deb"));
    assert.equal(c.linux.executableName, "jav-design");
    assert.deepEqual(c.fileAssociations?.[0], { ext: "jav", name: "Documento Jav", description: "Documento de Jav Design", role: "Editor", rank: "Owner", mimeType: JAV_MIME });
    assert.equal(c.electronFuses.runAsNode, true);
    assert.equal(c.electronFuses.onlyLoadAppFromAsar, true);
    assert.equal(c.electronFuses.enableNodeCliInspectArguments, false);
    assert.equal(c.nsis.deleteAppDataOnUninstall, false);
    assert.deepEqual(DESKTOP_MATRIX.mac.archs, ["arm64", "x64"]);
    assert.equal(unpackedDir("mac", "arm64"), "mac-arm64");
    assert.equal(unpackedDir("mac", "x64"), "mac");
    assert.equal(unpackedDir("win", "x64"), "win-unpacked");
    assert.equal(unpackedDir("linux", "arm64"), "linux-arm64-unpacked");
  });

  it("Nightly: identidad, carpetas e icono propios, valida contra el esquema y no reclama los .jav", async () => {
    const n = desktopBuilderConfig("nightly");
    await validateConfiguration(n, logger);
    assert.equal(n.appId, "studio.jav.design.nightly");
    assert.equal(n.productName, "Jav Design Nightly");
    assert.equal(n.directories.output, "release-nightly");
    assert.deepEqual(n.files, ["build/desktop-nightly/main.cjs", "package.json", "!**/node_modules/**"]);
    assert.deepEqual(n.extraMetadata, { main: "build/desktop-nightly/main.cjs", productName: "Jav Design Nightly" });
    assert.ok(n.extraResources.every((r) => r.from === "dist" || r.from.startsWith("build/desktop-nightly/")));
    assert.equal(n.linux.executableName, "jav-design-nightly");
    assert.equal(n.mac.icon, "nightly/AppIcon.icon");
    assert.equal(n.win.icon, "nightly/icon.png");
    // Sin asociación propia (Windows/Linux no la registran) y en macOS solo «Abrir con»: importa el UTI, no lo exporta.
    assert.equal("fileAssociations" in n, false);
    assert.equal("UTExportedTypeDeclarations" in n.mac.extendInfo, false);
    const info = n.mac.extendInfo as { UTImportedTypeDeclarations: { UTTypeIdentifier: string }[]; CFBundleDocumentTypes: { LSHandlerRank: string; LSItemContentTypes: string[] }[] };
    assert.equal(info.UTImportedTypeDeclarations[0]!.UTTypeIdentifier, `${APP_ID}.document`);
    assert.deepEqual(info.CFBundleDocumentTypes.map((t) => [t.LSHandlerRank, t.LSItemContentTypes]), [["Alternate", [`${APP_ID}.document`]]]);
  });

  it("producción sin cambios: mismo appId, salida, recursos y UTI exportado", () => {
    const p = desktopBuilderConfig();
    assert.deepEqual(p, desktopBuilderConfig("production"));
    assert.equal(p.productName, "Jav Design");
    assert.equal(p.directories.output, "release");
    assert.equal("extraMetadata" in p, false);
    assert.equal(p.mac.icon, "AppIcon.icon");
    assert.equal((p.mac.extendInfo as { UTExportedTypeDeclarations: { UTTypeIdentifier: string }[] }).UTExportedTypeDeclarations[0]!.UTTypeIdentifier, `${APP_ID}.document`);
    assert.ok(p.extraResources.every((r) => r.from === "dist" || r.from.startsWith("build/desktop/")));
  });
});
