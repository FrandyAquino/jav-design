import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { startupStatus, type DesktopStartup, type StartupStatus } from "../desktop/startup.ts";
import type { NativeProcessRow } from "./sprint15/nativeProcesses.ts";
import { channelFromArgs, withoutChannel, type DesktopChannel } from "../desktop/channel.ts";

export function rebuildOptions(all: string[]) {
  const channel: DesktopChannel = channelFromArgs(all);
  const args = withoutChannel(all);
  const options = { channel, open: false, verifyOnly: false, help: false, timeoutMs: 30_000 };
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (seen.has(arg)) throw new Error(`Opción repetida: ${arg}`);
    seen.add(arg);
    if (arg === "--open") options.open = true;
    else if (arg === "--verify-only") options.verifyOnly = true;
    else if (arg === "--help") options.help = true;
    else if (arg === "--timeout-ms") {
      const value = args[++i];
      if (!value || !/^\d+$/.test(value) || Number(value) < 100 || Number(value) > 120_000) throw new Error("--timeout-ms exige un entero entre 100 y 120000.");
      options.timeoutMs = Number(value);
    } else throw new Error(`Opción desconocida: ${arg}`);
  }
  if (options.open && options.verifyOnly) throw new Error("--verify-only no abre la app; usa --open para reconstruir y abrir.");
  return options;
}

/** Inventario de solo lectura; nunca acredita permiso para terminar un proceso. */
export function desktopProcesses(): NativeProcessRow[] {
  return execFileSync("/bin/ps", ["-axo", "pid=,ppid=,lstart=,command="], { encoding: "utf8", timeout: 5000 }).split("\n").flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+)$/.exec(line);
    return match ? [{ pid: Number(match[1]), parent: Number(match[2]), started: match[3], command: match[4] }] : [];
  });
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Procesos que impiden reconstruir o abrir **este** canal: los del propio artefacto y, al abrir, cualquier
 * `<productName>.app` del mismo canal (otra copia instalada). La app del otro canal nunca cuenta como conflicto.
 */
export function conflictingDesktops(rows: readonly NativeProcessRow[], artifact: string, opening: boolean, productName = "Jav Design"): NativeProcessRow[] {
  const sameChannel = new RegExp(`(?:^|/)${escapeRe(productName)}\\.app/Contents/`);
  return rows.filter(row => row.command.startsWith(`${artifact}/Contents/`) || opening && sameChannel.test(row.command));
}

export async function waitForDesktop(startupFile: string, expected: { buildId: string; desktopPid: number; executable: string }, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  let report: DesktopStartup | null = null;
  let health: unknown = null;
  let status: StartupStatus = "launch-timeout";
  while (Date.now() < deadline) {
    const previousReport = report;
    const previousHealth = health;
    health = null;
    try { report = JSON.parse(await readFile(startupFile, "utf8")) as DesktopStartup; } catch { report = null; }
    status = startupStatus(report, null, expected);
    if (status === "identity-mismatch" || status === "launch-failed") break;
    if (report && report.phase !== "starting" && report.serverPid !== null &&
        Number.isInteger(report.port) && report.port >= 1024 && report.port <= 65535) {
      const remaining = Math.max(1, deadline - Date.now());
      const signal = AbortSignal.timeout(Math.min(800, remaining));
      try {
        const response = await fetch(`http://127.0.0.1:${report.port}/api/health`, { signal, redirect: "error" });
        health = response.ok ? await response.json() : null;
      } catch {
        // Si el plazo total interrumpió la última sonda, conservar el diagnóstico
        // de la anterior solo para el mismo recibo. Un «ready» ya habría terminado el bucle.
        if (signal.aborted && remaining <= 800 && isDeepStrictEqual(report, previousReport)) health = previousHealth;
      }
    }
    status = startupStatus(report, health, expected);
    if (status === "ready" || status === "identity-mismatch" || status === "launch-failed") break;
    await new Promise(resolve => setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))));
  }
  return { status, report, health };
}
