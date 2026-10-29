/**
 * Comprobación de integridad de un trabajo: secuencia del registro y hashes de logs, informes y entregas.
 * No es una firma (quien puede escribir el registro puede recalcular hashes): detecta ediciones a mano,
 * líneas perdidas en medio y eventos forjados torpemente (no que se trunque el final), y `gate`/`deliver` se niegan a decidir sobre un registro roto.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isHuman, type FactoryEvent } from "./model.ts";

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function verifyJob(root: string, events: readonly FactoryEvent[]): string[] {
  const problems: string[] = [];
  const seen = new Set<number>();
  let prev = 0;
  for (const e of events) {
    if (seen.has(e.seq)) problems.push(`seq ${e.seq} repetido (dos escritores a la vez o edición a mano)`);
    else if (e.seq !== prev + 1) problems.push(`salto en la secuencia: ${prev} → ${e.seq}`);
    seen.add(e.seq);
    prev = Math.max(prev, e.seq);

    if (e.type === "approval.recorded" && !isHuman(e.actor)) problems.push(`aprobación ${e.data.gate} firmada por "${e.actor}" (no humano): ignorada`);
    if (e.type === "check.recorded") {
      const path = join(root, e.data.log);
      if (!existsSync(path)) problems.push(`falta el log de ${e.data.name}: ${e.data.log}`);
      else {
        const content = readFileSync(path, "utf8");
        // El log empieza con la línea del comando; el hash cubre la salida.
        const body = content.slice(content.indexOf("\n\n") + 2);
        if (sha(body) !== e.data.logSha256) problems.push(`el log de ${e.data.name} no coincide con su recibo (${e.data.log})`);
      }
    }
    if (e.type === "review.recorded" && e.data.artifactSha256) {
      const path = join(root, e.data.artifact);
      if (!existsSync(path) || sha(readFileSync(path)) !== e.data.artifactSha256) problems.push(`el informe de ${e.data.lane} no coincide con su registro (${e.data.artifact})`);
    }
    if (e.type === "artifact.added" && e.data.kind !== "spec") {
      const path = join(root, e.data.path);
      if (!existsSync(path) || sha(readFileSync(path)) !== e.data.sha256) problems.push(`el artefacto ${e.data.kind} no coincide con su registro (${e.data.path})`);
    }
  }
  return problems;
}

/** sha256 actual de un archivo, o "" si no existe. */
export function fileSha(path: string): string {
  return existsSync(path) ? sha(readFileSync(path)) : "";
}
