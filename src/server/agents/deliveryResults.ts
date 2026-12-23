import { randomUUID } from "node:crypto";
import type { DeliveryMethod } from "../api/deliveryCall.ts";
import type { DeliveryRead, DeliverySnapshot } from "./deliveryVerification.ts";

export const DELIVERY_RESULT_LIMITS = {
  entries: 64,
  bytes: 16 * 1024 * 1024,
  imageChars: 6 * 1024 * 1024,
  metadataBytes: 512 * 1024,
  roots: 256,
} as const;

type Mode = "producer" | "consumer";
interface Turn {
  token: string;
  agent: string;
  methods: ReadonlySet<DeliveryMethod>;
  mode?: Mode;
}
interface Entry {
  owner: string;
  docId: string;
  revision: string;
  roots: [id: string, hash: string][];
  image?: string;
  metadata: string;
  bytes: number;
}

export interface DeliveryResultAccess {
  mode?: Mode;
  current(): boolean;
  reuse(key: string, snapshot: DeliverySnapshot): Record<string, unknown> | undefined;
  remember(key: string, event: DeliveryRead, result: Record<string, unknown>): void;
}

const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");
function pngOf(result: Record<string, unknown>): string | undefined {
  const data = result.data;
  if (result.mimeType !== "image/png" || typeof data !== "string" || data.length > DELIVERY_RESULT_LIMITS.imageChars ||
    data.length % 4 !== 0 || !data.startsWith("iVBORw0KGgo") || !Buffer.from(data.slice(-20), "base64").subarray(-12).equals(PNG_END)) return;
  return data;
}

/** Resultados en memoria de un Diseñador para el Crítico de su misma ronda automática. */
export class DeliveryResults {
  private turns = new Map<string, Turn>();
  private entries = new Map<string, Entry>();
  private bytes = 0;

  begin(owner: string, agent: string, methods: ReadonlySet<DeliveryMethod>, mode?: Mode): string {
    this.end(owner, mode === "consumer");
    if (mode === "consumer" && ![...this.entries.values()].some(entry => entry.owner === owner)) mode = undefined;
    const token = randomUUID();
    this.turns.set(owner, { token, agent, methods, mode });
    return token;
  }

  end(owner: string, retain = false) {
    this.turns.delete(owner);
    if (!retain) this.clear(owner);
  }

  clear(owner: string) {
    for (const [key, entry] of this.entries) if (entry.owner === owner) this.drop(key);
  }

  invalidate(docId: string) {
    for (const [key, entry] of this.entries) if (entry.docId === docId) this.drop(key);
  }

  authorize(owner: string, agent: string, token: string, method: DeliveryMethod): DeliveryResultAccess | undefined {
    const turn = this.turns.get(owner);
    if (!turn || turn.token !== token || turn.agent !== agent || !turn.methods.has(method)) return;
    const current = () => this.turns.get(owner) === turn;
    const keyOf = (scope: string) => JSON.stringify([owner, method, scope]);
    return {
      mode: turn.mode,
      current,
      reuse: (scope, snapshot) => {
        if (turn.mode !== "consumer" || !current()) return;
        const key = keyOf(scope), entry = this.entries.get(key);
        if (!entry) return;
        if (entry.docId !== snapshot.docId || entry.revision !== snapshot.revision ||
          !entry.roots.every(([id, hash]) => snapshot.roots[id] === hash)) {
          this.drop(key);
          return;
        }
        this.entries.delete(key);
        this.entries.set(key, entry);
        const result = JSON.parse(entry.metadata) as Record<string, unknown>;
        if (entry.image !== undefined) result.data = entry.image;
        return result;
      },
      remember: (scope, event, result) => {
        if (turn.mode !== "producer" || !current()) return;
        const key = keyOf(scope);
        this.drop(key);
        const { before, after, rootIds } = event;
        if (event.agent !== turn.agent || (method === "screenshot") !== (event.kind === "screenshot") ||
          !event.ok || event.preview || event.truncated || before.docId !== after.docId || before.revision !== after.revision ||
          !rootIds.length || rootIds.length > DELIVERY_RESULT_LIMITS.roots) return;
        const roots: Entry["roots"] = [];
        for (const id of rootIds) {
          const hash = before.roots[id];
          if (!hash || hash !== after.roots[id]) return;
          roots.push([id, hash]);
        }
        let image: string | undefined;
        let metadata: string;
        if (method === "screenshot") {
          image = pngOf(result);
          if (!image) return;
          const { data: _data, ...rest } = result;
          metadata = JSON.stringify(rest);
        } else {
          if (event.truncated !== false || !Number.isSafeInteger(event.objectiveDefects) || event.objectiveDefects! < 0) return;
          metadata = JSON.stringify(result);
        }
        const metadataBytes = Buffer.byteLength(metadata) + Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify(roots));
        if (metadataBytes > DELIVERY_RESULT_LIMITS.metadataBytes) return;
        const bytes = metadataBytes + (image?.length ?? 0);
        while (this.entries.size >= DELIVERY_RESULT_LIMITS.entries || this.bytes + bytes > DELIVERY_RESULT_LIMITS.bytes) {
          const oldest = this.entries.keys().next().value;
          if (oldest === undefined) return;
          this.drop(oldest);
        }
        this.entries.set(key, { owner, docId: before.docId, revision: before.revision, roots, image, metadata, bytes });
        this.bytes += bytes;
      },
    };
  }

  private drop(key: string) {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.bytes -= entry.bytes;
    }
  }
}
