import { TeamStateSchema } from "../../core/agents/teamState.ts";
import { z } from "zod";
import { mkdir, open, rename, readdir, lstat } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { TeamState } from "../../core/agents/team.ts";
import {
  createRevertRecord,
  type RevertRecord,
} from "../../core/operations/revert.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { readCapped } from "../storage/regularFile.ts";
import { decodeCheckpoint } from "./checkpointRecovery.ts";
export interface TeamRecord {
  state: TeamState;
  checkpoint: RevertRecord;
  threadIds: string[];
  elapsedMs: number;
  coordinationTurns?: number;
  startedAt?: number;
  intent?: {
    before: string;
    after: string;
    checkpoint: RevertRecord;
    taskId?: string;
    revert?: boolean;
  };
}
export const teamHash = (doc: JavDocument) =>
  createHash("sha256").update(JSON.stringify(doc)).digest("hex");
const MAX_BYTES = 32 * 1024 * 1024;
export const MAX_STORED_TEAMS = 20;
// Conserva el formato histórico de mapas de .teams; solo estos campos son mapas.
const entries = z.object({ teamMap: z.array(z.unknown()) }).strict().transform(map => map.teamMap);
const checkpoint = z.object({
  nodes: entries, variables: entries, themes: entries, pages: entries, comments: entries,
  orders: entries.optional(),
}).passthrough().transform(decodeCheckpoint);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const storedRecord = z.object({
  state: TeamStateSchema,
  checkpoint,
  threadIds: z.array(z.string().min(1).max(128)),
  elapsedMs: z.number().finite().nonnegative(),
  coordinationTurns: z.number().int().min(0).max(20).optional(),
  startedAt: z.number().int().nonnegative().optional(),
  intent: z.object({
    before: hash, after: hash, checkpoint,
    taskId: z.string().min(1).max(128).optional(), revert: z.boolean().optional(),
  }).strict().optional(),
}).strict();

function readRecord(body: string, file: string): TeamRecord {
  const rec = storedRecord.parse(JSON.parse(body));
  const participants = rec.state.participants;
  if (rec.state.id + ".json" !== file ||
      new Set(participants.map(p => p.id)).size !== participants.length ||
      new Set(participants.map(p => p.name)).size !== participants.length)
    throw new Error("Identidad de equipo inválida.");
  return rec;
}

function encodeRecord(record: TeamRecord): string {
  const body = JSON.stringify(record, (_key, value: unknown) =>
    value instanceof Map ? { teamMap: [...value] } : value,
  );
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("El estado del equipo supera 32 MiB.");
  return body;
}

export class TeamStorage {
  private tail: Promise<void> = Promise.resolve();
  private isolated = new Set<string>();
  constructor(readonly dir: string) {}
  get isolatedCount() { return this.isolated.size; }
  isIsolated(id: string) { return this.isolated.has(id + ".json"); }
  private isolate(file: string, reason: "ilegible" | "inválido") {
    this.isolated.add(file);
    console.warn(`Equipo aislado (${reason}): ${file}. Revisa el original en la carpeta privada y reinicia para recuperarlo.`);
  }
  async init() {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if ((await lstat(this.dir)).isSymbolicLink())
      throw new Error("La carpeta privada de equipos no puede ser un enlace.");
  }
  async load(): Promise<TeamRecord[]> {
    const result: TeamRecord[] = [];
    const files = (await readdir(this.dir)).filter((file) =>
      /^team-[a-f0-9-]+\.json$/.test(file),
    );
    if (files.length > MAX_STORED_TEAMS)
      throw new Error("Demasiados estados de equipo guardados.");
    for (const file of files) {
      if (this.isolated.has(file)) continue;
      let reason: "ilegible" | "inválido" = "ilegible";
      try {
        const bytes = await readCapped(join(this.dir, file), MAX_BYTES);
        if (!bytes) throw new Error();
        reason = "inválido";
        result.push(readRecord(new TextDecoder("utf-8", { fatal: true }).decode(bytes), file));
      } catch {
        this.isolate(file, reason);
      }
    }
    return result;
  }
  /** Los errores del registro son locales. Los de escritura del disco se propagan al arranque. */
  async recover(record: TeamRecord, prepare: () => void): Promise<boolean> {
    let body: string;
    try {
      // Un JSON profundo puede leerse pero fallar al comparar las capas o volver a serializarlo.
      prepare();
      body = encodeRecord(record);
      readRecord(body, record.state.id + ".json");
    } catch {
      this.isolate(record.state.id + ".json", "inválido");
      return false;
    }
    // Una intención sin reconciliar se conserva byte a byte para su revisión manual.
    if (!record.intent) await this.write(record.state.id, body);
    return true;
  }
  async save(record: TeamRecord): Promise<void> {
    const id = record.state.id;
    if (this.isIsolated(id)) throw new Error("El estado aislado requiere recuperación manual.");
    const body = encodeRecord(record);
    try {
      readRecord(body, id + ".json");
    } catch {
      throw new Error("Estado de equipo inválido para guardar.");
    }
    await this.write(id, body);
  }
  private write(id: string, body: string): Promise<void> {
    const file = join(this.dir, id + ".json");
    const run = this.tail.then(async () => {
      if (this.isIsolated(id)) throw new Error("El estado aislado requiere recuperación manual.");
      const tmp = file + "." + randomUUID() + ".tmp";
      const handle = await open(tmp, "wx", 0o600);
      try {
        await handle.writeFile(body);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, file);
      const directory = await open(this.dir, "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    });
    this.tail = run.catch(() => {});
    return run;
  }
  async archive(record: TeamRecord): Promise<void> {
    await this.save(record);
    const directory = join(this.dir, "archive");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await lstat(directory)).isSymbolicLink()) throw new Error("El archivo de equipos no puede ser un enlace.");
    await rename(join(this.dir, record.state.id + ".json"), join(directory, record.state.id + ".json"));
  }
}
export const emptyTeamCheckpoint = (): RevertRecord => ({ ...createRevertRecord(), guardOrder: true });
