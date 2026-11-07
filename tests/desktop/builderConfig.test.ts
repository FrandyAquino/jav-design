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
    assert.deepEqual(c.fileAssociations[0], { ext: "jav", name: "Documento Jav", description: "Documento de Jav Design", role: "Editor", rank: "Owner", mimeType: JAV_MIME });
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
});
