/** Chrome para scripts de benchmark y QA: `CHROME_PATH` o la ruta habitual de cada plataforma. */
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function chromeCandidates(platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.map((r) => join(r, "Google", "Chrome", "Application", "chrome.exe"));
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"];
}

export function findChrome(): string {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv) {
    if (!existsSync(fromEnv)) throw new Error(`CHROME_PATH no existe: ${fromEnv}`);
    return fromEnv;
  }
  const found = chromeCandidates().find((p) => existsSync(p));
  if (!found) throw new Error("no se encontró Chrome; define CHROME_PATH");
  return found;
}

/** Versión del binario (`--version`); en Windows no imprime nada: se usa la del user agent. */
export function chromeVersion(path: string): string | null {
  try {
    return execFileSync(path, ["--version"], { encoding: "utf8", timeout: 10_000 }).trim() || null;
  } catch {
    return null;
  }
}
