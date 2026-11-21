import { TeamStateSchema } from "../../core/agents/teamState.ts";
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
export class TeamStorage {
  private tail: Promise<void> = Promise.resolve();
  constructor(readonly dir: string) {}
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
    if (files.length > 20)
      throw new Error("Demasiados estados de equipo guardados.");
    for (const file of files) {
      if (!/^team-[a-f0-9-]+\.json$/.test(file)) continue;
      const bytes = await readCapped(join(this.dir, file), MAX_BYTES);
      if (!bytes)
        throw new Error("No se puede leer el estado del equipo " + file);
      const rec = JSON.parse(bytes.toString(), (_k, v: unknown) => {
        if (
          v &&
          typeof v === "object" &&
          !Array.isArray(v) &&
          Object.keys(v).length === 1 &&
          "teamMap" in v
        ) {
          const entries = (v as { teamMap: unknown }).teamMap;
          if (!Array.isArray(entries)) throw new Error("Checkpoint inválido");
          return new Map(entries as [string, unknown][]);
        }
        return v;
      }) as TeamRecord;
      rec.state = TeamStateSchema.parse(rec.state);
      if (
        new Set(rec.state.participants.map((p) => p.id)).size !==
          rec.state.participants.length ||
        new Set(rec.state.participants.map((p) => p.name)).size !==
          rec.state.participants.length
      )
        throw new Error("Identidades de equipo duplicadas.");
      if (!rec?.state || rec.state.id + ".json" !== file)
        throw new Error("Estado de equipo inválido.");
      for (const key of [
        "nodes",
        "variables",
        "themes",
        "pages",
        "comments",
      ] as const)
        if (!(rec.checkpoint[key] instanceof Map))
          throw new Error("Checkpoint de equipo inválido.");
      if (rec.checkpoint.orders !== undefined && !(rec.checkpoint.orders instanceof Map)) throw new Error("Orden del checkpoint inválido.");
      if (
        !Array.isArray(rec.threadIds) ||
        !Number.isFinite(rec.elapsedMs) ||
        rec.elapsedMs < 0
      )
        throw new Error("Uso de equipo inválido.");
      if (rec.coordinationTurns !== undefined && (!Number.isInteger(rec.coordinationTurns) || rec.coordinationTurns < 0 || rec.coordinationTurns > 20)) throw new Error("Consultas de equipo inválidas.");
      result.push(rec);
    }
    return result;
  }
  save(record: TeamRecord): Promise<void> {
    const body = JSON.stringify(record, (_k, v: unknown) =>
      v instanceof Map ? { teamMap: [...v] } : v,
    );
    if (Buffer.byteLength(body) > MAX_BYTES)
      return Promise.reject(new Error("El estado del equipo supera 32 MiB."));
    const file = join(this.dir, record.state.id + ".json");
    const run = this.tail.then(async () => {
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
