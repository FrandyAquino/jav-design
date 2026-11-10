import { docText } from "../../src/server/storage/documents.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { blankDocument } from "../../src/core/library/starter.ts";
import { createDocLocks, type Exclusive } from "../../src/server/api/docLocks.ts";
import { createIdeBridge, type IdeChannel } from "../../src/server/ide/bridge.ts";
import { DocStore } from "../../src/server/storage/documents.ts";
import { Session } from "../../extension/src/session.ts";

/**
 * S7-R3 · `JavDocument`/`JavEditorProvider` reales (empaquetados con un módulo `vscode` simulado) contra el puente
 * real (`createIdeBridge` + `createDocLocks` + `DocStore` en una carpeta temporal) y la clase `Session` real con un
 * proceso hijo simulado (IPC asíncrono y ordenado, como `child_process`). Lo único falso es el host del IDE y el disco
 * del archivo del usuario.
 */

type Bytes = Uint8Array;

interface FakeHost {
  disk: () => Promise<Bytes>;
  writes: { text: string }[];
  writeGate: (() => Promise<void>) | null;
  warnings: string[];
}

const host: FakeHost = { disk: async () => new Uint8Array(), writes: [], writeGate: null, warnings: [] };
let tmp = "";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let ext: any;

class HostEmitter<T> {
  private listeners: ((e: T) => void)[] = [];
  event = (fn: (e: T) => void) => {
    this.listeners.push(fn);
    return { dispose: () => (this.listeners = this.listeners.filter((l) => l !== fn)) };
  };
  fire(e: T) {
    for (const l of this.listeners) l(e);
  }
}

before(async () => {
  tmp = await mkdtemp(join(tmpdir(), "jav-provider-test-"));
  (globalThis as Record<string, unknown>).__javTestVsCode = {
    workspace: {
      fs: {
        stat: async () => ({ size: (await host.disk()).byteLength }),
        readFile: () => host.disk(),
        writeFile: async (_uri: unknown, bytes: Bytes) => {
          if (host.writeGate) await host.writeGate();
          host.writes.push({ text: new TextDecoder().decode(bytes) });
        },
      },
      createFileSystemWatcher: () => ({ onDidChange() {}, dispose() {} }),
    },
    Uri: { joinPath: () => ({}), parse: (s: string) => ({ toString: () => s }) },
    RelativePattern: class {},
    EventEmitter: HostEmitter,
    CancellationError: class extends Error {},
    commands: { executeCommand: async () => undefined },
    window: { showWarningMessage: (text: string) => void host.warnings.push(text) },
  };
  const outfile = join(tmp, "provider.mjs");
  await build({
    entryPoints: [join(import.meta.dirname, "../../extension/src/provider.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    logLevel: "silent",
    plugins: [{
      name: "vscode-simulado",
      setup(b) {
        b.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "vscode-simulado" }));
        b.onLoad({ filter: /.*/, namespace: "vscode-simulado" }, () => ({
          contents: "const v = globalThis.__javTestVsCode; export const { workspace, Uri, RelativePattern, EventEmitter, CancellationError, commands, window } = v;",
        }));
      },
    }],
  });
  ext = await import(pathToFileURL(outfile).href);
});

after(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const tick = () => new Promise((r) => setImmediate(r));

/** Servidor de una sesión en el mismo proceso: DocStore + candados + puente reales, conectados a una `Session` real. */
async function world(name = "Original") {
  const dir = await mkdtemp(join(tmp, "docs-"));
  const store = new DocStore(dir);
  await store.init();
  const id = await store.create(name);
  await store.activate(id);
  const exclusive: Exclusive = createDocLocks();
  const toServer = new EventEmitter();
  const child = new EventEmitter() as EventEmitter & { connected: boolean; pid: number; send: (m: unknown, cb?: (e: Error | null) => void) => boolean; stdout: null; stderr: null };
  child.connected = true;
  child.pid = 0;
  child.stdout = null;
  child.stderr = null;
  // IPC asíncrono y ordenado en los dos sentidos.
  child.send = (m, cb) => {
    setImmediate(() => toServer.emit("message", JSON.parse(JSON.stringify(m))));
    cb?.(null);
    return true;
  };
  const channel = {
    send: (m: unknown) => setImmediate(() => child.emit("message", JSON.parse(JSON.stringify(m)))),
    on: (event: string, fn: (...a: unknown[]) => void) => toServer.on(event, fn),
    off: (event: string, fn: (...a: unknown[]) => void) => toServer.off(event, fn),
  } as unknown as IdeChannel;
  const SessionCtor = Session as unknown as new (dir: string, port: number, instanceId: string, child: unknown) => Session;
  const session = new SessionCtor(dir, 0, "test", child);
  (session as unknown as { dispose: () => Promise<void> }).dispose = async () => {};
  const bridge = createIdeBridge({ store, exclusive, editors: () => 2, docId: id, channel, shutdown: () => {} });
  const changes: unknown[] = [];
  const doc = new ext.JavDocument({ scheme: "untitled", path: `/x/${id}.jav` }, session, (d: unknown) => changes.push(d), () => {}, false, { appendLine() {} });
  const provider = new ext.JavEditorProvider({ serverDir: "", editorDir: "", storageDir: "" }, { appendLine() {} });
  const humanEdit = (name: string) =>
    exclusive(id, async () => {
      const current = await store.get(id);
      await store.commit(id, { ...current, name }, { agent: "Tú", summary: name, nodeIds: [] });
    });
  const cleanup = async () => {
    bridge.dispose();
    await store.flush().catch(() => {});
  };
  host.warnings = [];
  host.writes = [];
  host.writeGate = null;
  return { store, id, exclusive, session, doc, provider, changes, humanEdit, cleanup };
}

const setDisk = (text: string) => {
  host.disk = async () => new TextEncoder().encode(text);
};

test("S7-R3: una edición de otra vista mientras la recarga externa espera el candado se conserva; sucio y aviso", async () => {
  const w = await world();
  try {
    setDisk(JSON.stringify(blankDocument("External")));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    // La otra vista tiene el candado: su commit llega antes que la recarga, después de que la extensión decidiera.
    const human = w.exclusive(w.id, async () => {
      entered();
      await gate;
      const current = await w.store.get(w.id);
      await w.store.commit(w.id, { ...current, name: "UNSAVED USER EDIT" }, { agent: "Tú", summary: "edit", nodeIds: [] });
    });
    await inside;
    const reload = w.doc.externalChange();
    // Deja que la extensión lea el disco, pida la revisión limpia y encole el replace detrás del candado.
    for (let i = 0; i < 20; i++) await tick();
    release();
    await human;
    await reload;
    assert.equal((await w.store.get(w.id)).name, "UNSAVED USER EDIT", "la edición humana sigue viva");
    assert.equal(w.doc.dirty, true);
    assert.ok(w.changes.length >= 1, "el host recibe el cambio (pestaña sucia)");
    assert.equal(host.warnings.length, 1);
    assert.match(host.warnings[0]!, /cambió en disco y aquí hay cambios sin guardar/);
  } finally {
    await w.cleanup();
  }
});

test("S7-R3: recarga externa limpia sustituye sin ensuciar; una edición posterior sí ensucia", async () => {
  const w = await world();
  try {
    setDisk(JSON.stringify(blankDocument("External")));
    await w.doc.externalChange();
    assert.equal((await w.store.get(w.id)).name, "External");
    assert.equal(w.doc.dirty, false);
    assert.deepEqual(host.warnings, []);
    await w.humanEdit("Después");
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(w.doc.dirty, true, "un evento own no limpia ni tapa lo posterior");
  } finally {
    await w.cleanup();
  }
});

test("S7-R3: lecturas externas viejas se descartan; solo se aplica el contenido más reciente, en serie", async () => {
  const w = await world();
  try {
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    let reads = 0;
    host.disk = async () => {
      reads++;
      if (reads === 1) {
        await oldGate;
        return new TextEncoder().encode(JSON.stringify(blankDocument("OLD")));
      }
      return new TextEncoder().encode(JSON.stringify(blankDocument("NEW")));
    };
    const first = w.doc.externalChange();
    await tick();
    const second = w.doc.externalChange();
    // La lectura vieja termina la última (sin serializar, pisaría a la nueva).
    await new Promise((r) => setTimeout(r, 50));
    releaseOld();
    await Promise.all([first, second]);
    assert.equal((await w.store.get(w.id)).name, "NEW");
    const names = w.store.activity.filter((a) => a.docId === w.id).map((a) => a.summary);
    assert.equal(names.filter((s) => s === "Recargar el archivo cambiado fuera").length, 1, "un único replace");
  } finally {
    await w.cleanup();
  }
});

test("S7-R3: guardar con una edición concurrente deja sucio; el eco del propio guardado no es un cambio externo", async () => {
  const w = await world();
  try {
    await w.humanEdit("Editado");
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(w.doc.dirty, true);
    host.writeGate = async () => {
      // Mientras se escribe: llega otra edición y el vigilante avisa (y lee) antes de que termine el propio guardado.
      await w.humanEdit("Durante el guardado");
      setDisk(docText({ ...(await w.store.get(w.id)), name: "Editado" }));
      await w.doc.externalChange();
    };
    await w.provider.saveCustomDocument(w.doc);
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(w.doc.dirty, true, "lo editado después de la instantánea sigue sucio");
    assert.equal((await w.store.get(w.id)).name, "Durante el guardado", "nada se recargó encima");
    assert.deepEqual(host.warnings, []);
    assert.match(host.writes[0]!.text, /"name": "Editado"/);
  } finally {
    await w.cleanup();
  }
});

test("S7-R3: revertir (orden explícita) descarta lo no guardado y queda limpio; lo posterior sigue sucio", async () => {
  const w = await world();
  try {
    await w.humanEdit("Sin guardar");
    for (let i = 0; i < 5; i++) await tick();
    setDisk(JSON.stringify(blankDocument("Disco")));
    await w.provider.revertCustomDocument(w.doc);
    assert.equal((await w.store.get(w.id)).name, "Disco");
    assert.equal(w.doc.dirty, false);
    await w.humanEdit("Tras revertir");
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(w.doc.dirty, true);
  } finally {
    await w.cleanup();
  }
});
