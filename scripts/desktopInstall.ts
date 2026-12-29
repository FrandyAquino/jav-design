/**
 * Instalación local de la app de macOS (decisiones puras, probadas en tests/scripts/desktopInstall.test.ts).
 * El script `install-desktop.ts` ejecuta los pasos; aquí solo se decide qué se toca y en qué orden.
 */
import { isAbsolute, join } from "node:path";
import { channelFromArgs, channelIdentity, withoutChannel, type DesktopChannel } from "../desktop/channel.ts";
import type { NativeProcessRow } from "./sprint15/nativeProcesses.ts";

export interface InstallOptions {
  channel: DesktopChannel;
  dest: string;
  help: boolean;
}

/** `--channel` es obligatorio (también para producción) y `--dest` debe ser absoluto (por defecto /Applications). */
export function installOptions(all: readonly string[]): InstallOptions {
  if (all.includes("--help")) return { channel: "production", dest: "/Applications", help: true };
  if (!all.includes("--channel")) throw new Error("Indica el canal: --channel nightly o --channel production.");
  const channel = channelFromArgs(all);
  const args = withoutChannel(all);
  let dest = "/Applications";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dest") {
      const value = args[++i];
      if (!value || !isAbsolute(value) || value.includes("\0")) throw new Error("--dest exige una carpeta absoluta.");
      dest = value.replace(/\/+$/, "") || "/";
    } else throw new Error(`Opción desconocida: ${args[i]}`);
  }
  return { channel, dest, help: false };
}

/** Rutas de una instalación: destino final, copia temporal y respaldo de la versión anterior (mismo volumen). */
export function installPlan(channel: DesktopChannel, dest: string, stamp: string) {
  const { productName } = channelIdentity(channel);
  const app = `${productName}.app`;
  return {
    productName,
    target: join(dest, app),
    staging: join(dest, `.${app}.installing-${stamp}`),
    previous: join(dest, `.${app}.previous-${stamp}`),
  };
}

/** Procesos que ejecutan la app instalada de este canal. La del otro canal nunca bloquea la instalación. */
export function runningInstalled(rows: readonly NativeProcessRow[], target: string): NativeProcessRow[] {
  return rows.filter((row) => row.command.startsWith(`${target}/Contents/`));
}

/** Un recibo sirve si es del canal pedido, apunta al artefacto que se va a copiar y su firma se comprobó. */
export function receiptProblem(receipt: Record<string, unknown>, expected: { channel: DesktopChannel; artifact: string; buildId: string; artifactHash: string }): string | null {
  if ((receipt.channel ?? "production") !== expected.channel) return `El recibo es del canal ${String(receipt.channel ?? "production")}.`;
  if (receipt.artifact !== expected.artifact) return "El recibo no corresponde a este artefacto.";
  if (receipt.buildId !== expected.buildId) return "El recibo no coincide con la identidad del build.";
  if (receipt.artifactHash !== expected.artifactHash) return "El artefacto cambió después de empaquetarlo.";
  if (receipt.signingVerified !== true || receipt.cross === true || receipt.os !== "mac") return "El recibo no acredita una firma nativa de macOS.";
  return null;
}
