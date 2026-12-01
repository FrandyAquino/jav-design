/**
 * Configuración de electron-builder 26.17 para la app de escritorio (fuente única; `scripts/package-desktop.ts` la
 * escribe en `build/desktop/electron-builder.json` y la pasa con `--config`, así que el campo `build` de
 * package.json deja de usarse). Esquema comprobado contra `node_modules/app-builder-lib/scheme.json` en
 * tests/desktop/builderConfig.test.ts.
 *
 * Plataformas: macOS arm64 y x64 (Intel) por separado, Windows x64/arm64 (NSIS + zip portátil) y Linux x64/arm64
 * (AppImage + deb). Asociación de `.jav`: macOS (Info.plist + UTI exportado), Windows solo con el instalador NSIS (el
 * zip portátil no toca el registro) y Linux con el .deb (tipo MIME + `.desktop` con `%U`); el AppImage solo si un
 * integrador de AppImage lo instala.
 */
import { APP_ID, JAV_MIME } from "../desktop/platform.ts";

export const PRODUCT_NAME = "Jav Design";

export type DesktopOs = "mac" | "win" | "linux";
export type DesktopArch = "arm64" | "x64";

/** Matriz declarada (lo que se puede pedir); lo que se ha verificado de verdad está en docs/sprint7-desktop.md. */
export const DESKTOP_MATRIX: Record<DesktopOs, { archs: DesktopArch[]; targets: string[] }> = {
  mac: { archs: ["arm64", "x64"], targets: ["dir", "dmg", "zip"] },
  win: { archs: ["x64", "arm64"], targets: ["dir", "nsis", "zip"] },
  linux: { archs: ["x64", "arm64"], targets: ["dir", "AppImage", "deb"] },
};

/** Carpeta de `release/` que crea electron-builder para el destino `dir`. */
export function unpackedDir(os: DesktopOs, arch: DesktopArch): string {
  if (os === "mac") return arch === "arm64" ? "mac-arm64" : "mac";
  if (os === "win") return arch === "arm64" ? "win-arm64-unpacked" : "win-unpacked";
  return arch === "arm64" ? "linux-arm64-unpacked" : "linux-unpacked";
}

export function desktopBuilderConfig() {
  return {
    appId: APP_ID,
    productName: PRODUCT_NAME,
    directories: { output: "release", buildResources: "desktop" },
    files: ["build/desktop/main.cjs", "package.json", "!**/node_modules/**"],
    extraResources: [
      { from: "build/desktop/build-identity.json", to: "build-identity.json" },
      { from: "dist", to: "editor" },
      { from: "build/desktop/server", to: "server" },
      // electron-builder omite node_modules en el recorrido general de recursos.
      { from: "build/desktop/server/node_modules/esbuild-wasm", to: "server/node_modules/esbuild-wasm", filter: ["**/*"] },
      { from: "build/desktop/server/node_modules/tailwindcss", to: "server/node_modules/tailwindcss", filter: ["**/*"] },
    ],
    // Sin icono propio por asociación: cada plataforma usa el de la app en su formato (.icns/.ico).
    fileAssociations: [
      { ext: "jav", name: "Documento Jav", description: "Documento de Jav Design", role: "Editor", rank: "Owner", mimeType: JAV_MIME },
    ],
    electronLanguages: ["es", "en"],
    electronFuses: {
      // El servidor y el MCP corren como Node dentro del propio ejecutable (ELECTRON_RUN_AS_NODE).
      runAsNode: true,
      enableCookieEncryption: true,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
      resetAdHocDarwinSignature: true,
    },
    mac: {
      category: "public.app-category.graphics-design",
      // Icon Composer (macOS 26): sin `Assets.car` el sistema encierra el icono en una placa gris y lo recorta.
      // electron-builder compila `desktop/AppIcon.icon` con `actool` (Xcode 26) y genera también el `.icns`.
      icon: "AppIcon.icon",
      target: [{ target: "dir", arch: ["arm64"] }],
      // Sin identidad: `package-desktop.ts` firma ad hoc después (`codesign --sign -`), como hasta ahora en ARM.
      identity: null,
      darkModeSupport: true,
      extendInfo: {
        UTExportedTypeDeclarations: [
          {
            UTTypeIdentifier: `${APP_ID}.document`,
            UTTypeDescription: "Documento Jav",
            UTTypeConformsTo: ["public.json", "public.data"],
            UTTypeTagSpecification: { "public.filename-extension": ["jav"], "public.mime-type": [JAV_MIME] },
          },
        ],
      },
    },
    win: {
      icon: "icon.png",
      target: [
        { target: "nsis", arch: ["x64", "arm64"] },
        { target: "zip", arch: ["x64", "arm64"] },
      ],
      // Sin certificado no se firma; `resedit` sigue poniendo icono, versión y nivel `asInvoker`.
      requestedExecutionLevel: "asInvoker",
    },
    nsis: {
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      // Los documentos viven en Documentos\Jav Design: desinstalar nunca los borra.
      deleteAppDataOnUninstall: false,
    },
    linux: {
      icon: "icon.png",
      // Sin espacios: el `.desktop` y los lanzadores lo invocan por nombre.
      executableName: "jav-design",
      category: "Graphics",
      synopsis: "Canvas de diseño local con agentes",
      description: "Canvas de diseño local donde tú y tus agentes diseñan juntos.",
      maintainer: PRODUCT_NAME,
      vendor: PRODUCT_NAME,
      target: [
        { target: "AppImage", arch: ["x64", "arm64"] },
        { target: "deb", arch: ["x64", "arm64"] },
      ],
    },
  };
}
