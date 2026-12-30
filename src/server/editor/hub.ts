import { damagedNoticeKey, type DamagedNotice } from "../../core/model/damagedProject.ts";
import { ActivityJournal } from "./activityJournal.ts";
import { createActivityActors, currentActorKind } from "../agents/activityActor.ts";
import type { CommitReceipt, JournalMessage } from "../../core/agents/activityJournal.ts";
import type { TeamPresence, TeamState } from "../../core/agents/team.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import { ThreadPublisher } from "./threadPublisher.ts";
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EditorContextScope, EditorView } from '../collaboration/context.ts';
import { randomUUID } from "node:crypto";
import { HumanPresence } from '../collaboration/presence.ts';
import { MAX_PENDING_CAPTURES, presenceSessionId, type PresenceEntry } from "../../core/editorProtocol.ts";
import type { WebSocket } from "ws";
import { createDocumentDelta } from "../../core/operations/documentDelta.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { EditorBridge } from "../api/rpc.ts";
import { canvasChanges } from "../../core/agents/canvasChanges.ts";
import type { DiagnosticCommit, DiagnosticDelta, DiagnosticRevision, DiagnosticStage, FrameObservation } from "../../core/agents/diagnosticEvents.ts";
import type { CommittedEvent, DocInfo, DocStore } from "../storage/documents.ts";

/** Lo máximo que se encola para un editor suspendido antes de cortarlo (no acumula documentos sin fin). */
const MAX_BUFFERED = 32 * 1024 * 1024;

interface DocumentClient {
  /** Pidió `doc:subscribe` protocol 1: recibe `doc:delta` en vez de snapshots. */
  incremental: boolean;
  scans?: boolean;
  timeline?: boolean;
  session?: string;
  docId?: string;
  /** Última revisión enviada a este cliente (null: necesita snapshot). */
  revision: number | null;
  /** Versión del catálogo de proyectos que ya tiene (issue #25): un delta solo lo lleva si cambió. */
  catalog?: number;
  /** Avisos de proyecto dañado ya enviados a esta conexión (`kind:id`). */
  notified?: Set<string>;
}

interface PendingRequest {
  stage?: string;
  since?: number;
  times?: Record<string,number>;
  target: WebSocket;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/** Separación mínima entre dos lecturas de la carpeta pedidas con `doc:catalog`. */
const CATALOG_REFRESH_MIN_MS = 250;

/**
 * Editores conectados por WebSocket: difusión de mensajes, sincronización del documento activo
 * (snapshot o delta por revisión) y peticiones al editor (capturas) con su respuesta `result`.
 */
export class EditorHub {
  readonly threadUpdates = new ThreadPublisher<WebSocket>((ws, data) => this.send(ws, data));
  readonly humans = new HumanPresence(() => {
    const data = JSON.stringify({ type: 'human:peers', peers: this.humans.list() });
    for (const ws of this.editors) if (this.humans.get(ws)) this.send(ws, data);
  });

  private humanPending = new Map<WebSocket, Promise<void>>();
  private localNavigation = new AsyncLocalStorage<boolean>();
  private humanTask(ws: WebSocket, work: () => Promise<void>) {
    const next = (this.humanPending.get(ws) ?? Promise.resolve()).catch(() => {}).then(() => this.editors.has(ws) ? work() : undefined);
    this.humanPending.set(ws, next);
    void next.finally(() => { if (this.humanPending.get(ws) === next) this.humanPending.delete(ws); }).catch(() => {});
    return next;
  }
  /**
   * Documento activo para la presencia, o nada si no se puede leer: la presencia de un editor que aún no recibió el
   * primer snapshot puede llegar antes de sustituir un activo dañado; ese caso lo cuenta `doc:notice` (#24), no un
   * error genérico con el motivo del analizador.
   */
  private presenceDoc(id: string) {
    return this.store.get(id).catch(() => null);
  }
  humanUpdate(ws: WebSocket, raw: Record<string, unknown>) {
    return this.humanTask(ws, async () => {
      const id = this.store.active, doc = await this.presenceDoc(id);
      if (doc && this.store.active === id) this.humans.update(ws, raw, id, doc);
    });
  }
  humanPage(ws: WebSocket, pageId: string, docId?: string) {
    const id = docId ?? this.store.active;
    return this.humanTask(ws, async () => {
      const doc = await this.store.get(id);
      if (this.store.active !== id) throw new Error('Cambió el documento.');
      if (!this.humans.get(ws)) return;
      this.humans.setPage(ws, id, pageId, doc);
      // El MCP externo conserva la última página elegida, sin mover otras ventanas.
      await this.localNavigation.run(true, () => this.store.setActivePage(id, pageId));
      this.send(ws, JSON.stringify({ type: 'page', id, page: pageId }));
    });
  }
  humanSelection(ws: WebSocket, ids: unknown, docId?: string, pageId?: string) {
    return this.humanTask(ws, async () => {
      const id = this.store.active, doc = await this.presenceDoc(id);
      if (!doc || this.store.active !== id || (docId !== undefined && docId !== id)) return;
      if (pageId && this.humans.get(ws)?.pageId !== pageId) this.humans.setPage(ws, id, pageId, doc);
      this.humans.setSelection(ws, ids, id, doc);
    });
  }
  async humanContext(ws: WebSocket): Promise<EditorContextScope | undefined> {
    const joined = this.humans.get(ws);
    await this.humanPending.get(ws);
    const peer = this.humans.get(ws);
    if (joined && !peer) throw new Error('El editor se desconectó antes de enviar el encargo.');
    const view = this.views.get(ws);
    return peer?.docId && peer.pageId ? { docId: peer.docId, pageId: peer.pageId, selection: [...peer.selection], ...(view && {windowId:view.windowId}) } : undefined;
  }
  broadcastPage(id: string, page: string) {
    if (!this.localNavigation.getStore()) this.broadcast({ type: 'page', id, page });
  }

  joinHuman(ws: WebSocket, name: unknown) {
    const peer = this.humans.join(ws, name);
    this.send(ws, JSON.stringify({ type: 'human:self', id: peer.id }));
  }

  private editors = new Set<WebSocket>();
  private views = new Map<WebSocket, EditorView>();
  private windowIds = new WeakMap<WebSocket, string>();
  private viewGeneration = 0;

  setView(ws: WebSocket, msg: {docId?: string; page?: string; ids: string[]; home?: boolean}) {
    if (!this.editors.has(ws) || msg.docId !== this.store.active || typeof msg.page !== "string" || !msg.page || msg.page.length > 256) return;
    const previous = this.views.get(ws);
    const home = msg.home === true;
    const selection = !home && Array.isArray(msg.ids) ? msg.ids.slice(0, 200).filter(id => typeof id === "string" && id.length <= 256) : [];
    if (previous?.docId === msg.docId && previous.pageId === msg.page && previous.home === home &&
        previous.selection.length === selection.length && selection.every((id, i) => id === previous.selection[i])) return;
    this.views.set(ws, { windowId: this.windowIds.get(ws)!, generation: ++this.viewGeneration,
      docId: msg.docId, pageId: msg.page, home, selection });
  }
  private nativeEditors = new Set<WebSocket>();
  private clients = new Map<WebSocket, DocumentClient>();
  private revision = 0;
  /** La lista de proyectos puede cambiar sin invalidar las capas del documento activo. */
  private contentRevision = 0;
  /** Una sola base compartida para los deltas, no un documento por editor y revisión. */
  private published: { id: string; revision: number; doc: JavDocument } | null = null;
  private pending = new Map<number, PendingRequest>();
  private diagnosticDocumentKey = randomUUID();
  private diagnosticCommits = new Map<WebSocket, { before: JavDocument; after: JavDocument; docId: string; marker: DiagnosticDelta; at: number }>();
  private reqSeq = 0;
  private scheduled = false;
  /**
   * Catálogo de proyectos versionado aparte del documento (issue #25): una edición de capas no vuelve a enumerar la
   * carpeta. Se invalida al abrir, crear, renombrar, duplicar o borrar (`documents`/`active`), al conectar y con la
   * actualización explícita `doc:catalog` para cambios externos.
   */
  private catalog: { version: number; documents: DocInfo[] } | null = null;
  private catalogVersion = 0;
  private catalogLoad: Promise<{ version: number; documents: DocInfo[] }> | null = null;

  private invalidateCatalog() {
    this.catalog = null;
    this.catalogLoad = null;
    this.catalogVersion++;
  }

  private async currentCatalog() {
    if (this.catalog) return this.catalog;
    const version = this.catalogVersion;
    const load = this.catalogLoad ??= Promise.resolve(this.listDocuments()).then(documents => ({ version, documents }));
    try {
      const loaded = await load;
      if (this.catalogVersion === version) this.catalog = loaded;
      return loaded;
    } finally {
      if (this.catalogLoad === load) this.catalogLoad = null;
    }
  }

  /** Lectura de `doc:catalog` que aún no ha empezado a listar: una petición nueva puede unirse a ella. */
  private catalogQueued: Promise<void> | null = null;
  /** Lectura de `doc:catalog` que ya está listando la carpeta. */
  private catalogListing: Promise<void> | null = null;
  private catalogRefreshedAt = -Infinity;
  /** Espera de la lectura en cola; `terminateAll` la corta y la lectura ya no lista. */
  private catalogDelay: { timer: ReturnType<typeof setTimeout>; resolve: () => void } | null = null;
  private terminated = false;

  /**
   * Vuelve a listar la carpeta (cambios externos); solo publica si el catálogo cambió. Las peticiones concurrentes
   * comparten lectura sin recibir una lista anterior a ellas: se unen a la que aún no empezó o esperan a la siguiente
   * tras la que está en curso. Como mucho una lectura en curso y otra en cola, separadas por `CATALOG_REFRESH_MIN_MS`.
   */
  refreshCatalog(): Promise<void> {
    if (this.catalogQueued) return this.catalogQueued;
    const previous = this.catalogListing;
    const self: { run?: Promise<void> } = {};
    const run = (async () => {
      // Siempre tras una espera: `self.run` ya está asignado cuando se compara abajo.
      await (previous ? previous.catch(() => {}) : Promise.resolve());
      const run = self.run!;
      const wait = this.catalogRefreshedAt + CATALOG_REFRESH_MIN_MS - Date.now();
      if (wait > 0) {
        await new Promise<void>(resolve => { this.catalogDelay = { timer: setTimeout(resolve, wait), resolve }; });
        this.catalogDelay = null;
      }
      if (this.terminated) {
        if (this.catalogQueued === run) this.catalogQueued = null;
        return;
      }
      // Desde aquí la lista es posterior a cada petición que se unió a esta lectura.
      if (this.catalogQueued === run) this.catalogQueued = null;
      this.catalogListing = run;
      this.catalogRefreshedAt = Date.now();
      try { await this.refreshCatalogNow(); }
      finally { if (this.catalogListing === run) this.catalogListing = null; }
    })();
    self.run = run;
    this.catalogQueued = run;
    return run;
  }

  private async refreshCatalogNow() {
    const previous = this.catalog;
    const version = ++this.catalogVersion;
    this.catalog = null;
    this.catalogLoad = null;
    const loaded = await this.currentCatalog();
    if (previous && loaded.version === version && JSON.stringify(previous.documents) === JSON.stringify(loaded.documents)) {
      // Sin cambios: los clientes al día conservan su versión y no se envía nada.
      this.catalog = { ...loaded, version: previous.version };
      this.catalogVersion = previous.version;
      return;
    }
    this.receipt = undefined;
    this.revision++;
    this.scheduleDoc();
  }

  /** El nombre del activo cambia con sus propias ediciones: se actualiza su entrada sin enumerar la carpeta. */
  private catalogWith(catalog: { version: number; documents: DocInfo[] }, id: string, doc: JavDocument) {
    const index = catalog.documents.findIndex(d => d.id === id);
    if (index < 0 || catalog.documents[index].name === doc.name || this.catalog !== catalog) return catalog;
    const documents = catalog.documents.slice();
    documents[index] = { ...documents[index], name: doc.name, updatedAt: doc.meta?.updatedAt ?? documents[index].updatedAt };
    return this.catalog = { version: ++this.catalogVersion, documents };
  }

  private journal: ActivityJournal;
  private receipt?: CommitReceipt;
  private proposals = new WeakMap<JavDocument, {
    receipt?: (observed: DiagnosticRevision) => DiagnosticCommit | undefined;
    sessionId?: string;
  }>();
  get activitySession() { return this.journal.session; }

  private newJournal() {
    return new ActivityJournal(this.store.active, (message: JournalMessage) => {
      const data = JSON.stringify(message);
      for (const [ws, client] of this.clients) {
        if (client.timeline && client.session === message.session) this.send(ws, data);
      }
    });
  }

  private syncJournal(ws: WebSocket, client: DocumentClient) {
    if (!client.timeline || client.docId !== this.journal.docId || client.session === this.journal.session) return;
    if (this.send(ws, JSON.stringify(this.journal.snapshot()))) client.session = this.journal.session;
  }

  /** Un candidato descartado por CAS o por no cambiar nada nunca se publica como commit. */
  traceProposal(next: JavDocument, receipt?: (observed: DiagnosticRevision) => DiagnosticCommit | undefined, external?: unknown) {
    this.proposals.set(next, { receipt, sessionId: presenceSessionId(external) });
  }

  private committed(event: CommittedEvent) {
    // Solo commits de agentes: la línea de tiempo usa el mismo actor por origen que la actividad.
    if (event.docId !== this.journal.docId || currentActorKind(event.agent) !== "agent") return;
    const proposal = this.proposals.get(event.next);
    this.proposals.delete(event.next);
    const activity = this.store.activity.at(-1);
    this.journal.commit(event.agent, this.store.headRevision(event.docId), activity?.nodeIds ?? [], activity?.pageId, proposal?.sessionId);
    if (!proposal?.receipt || event.via !== "commit") return;
    const proof = proposal.receipt({ documentKey: this.journal.session, revision: this.revision });
    if (!proof) return;
    const before = treeIndex(event.prev), after = treeIndex(event.next);
    const inserted = activity?.nodeIds.filter(id => !before.node(id) && after.node(id)).slice(0, 12) ?? [];
    this.receipt = { proof, inserted };
  }

  publishPresence(entry: PresenceEntry) {
    this.journal.presence(entry);
    this.broadcast({ type: "presence", entry });
  }

  publishTeam(state: TeamState, presence: TeamPresence[]) {
    this.journal.team(state, presence);
    this.broadcast({ type: "team:state", state, presence });
  }

  /** Actor tipado de cada entrada de actividad; se suscribe primero para leer el origen del commit. */
  readonly activityActors: ReturnType<typeof createActivityActors>;

  constructor(private store: DocStore, private readonly listDocuments = () => store.list()) {
    this.activityActors = createActivityActors(store);
    this.journal = this.newJournal();
    store.on("committed", (event: CommittedEvent) => this.committed(event));
    store.on("change", (id: string) => {
      if (id !== store.active) return;
      this.receipt = undefined;
      this.contentRevision = ++this.revision;
      this.scheduleDoc();
    });
    store.on("active", () => {
      this.journal = this.newJournal();
      this.proposals = new WeakMap();
      if (store.activity) this.broadcast({ type: "activity:history", entries: store.activity.filter(e => e.docId === store.active).map(e => this.activityActors.attach(e)) });
      for (const client of this.clients.values()) { client.session = undefined; client.docId = undefined; }
      for (const [ws, pending] of this.diagnosticCommits) this.diagnosticUnavailable(ws, pending.marker, "superseded");
      this.diagnosticCommits.clear();
      this.diagnosticDocumentKey = randomUUID();
      this.humans.clearDocument();
      this.views.clear();
      this.receipt = undefined;
      this.contentRevision = ++this.revision;
      this.published = null;
      this.invalidateCatalog();
      this.scheduleDoc();
    });
    // Renombrar, duplicar o borrar otro documento: la lista viaja con el documento activo (delta vacío si no cambió).
    store.on("documents", () => {
      this.invalidateCatalog();
      this.receipt = undefined;
      this.revision++;
      this.scheduleDoc();
    });
    // El resultado de disco no cambia el contenido ni invalida el índice visual.
    store.on("saveStatus", (id: string) => {
      if (id !== store.active || !this.editors.size) return;
      this.broadcast({ type: "doc:save", id, revision: this.revision, status: store.saveStatus(id) });
    });
  }

  get size() {
    return this.editors.size;
  }

  /** Una captura dirigida nunca cambia de destinatario tras una desconexión. */
  readonly bridge: EditorBridge = {
    views: () => Array.from(this.views.values(), v => ({...v, selection: [...v.selection]})),
    connected: () => this.editors.size > 0,
    nativeConnected: () => [...this.nativeEditors].some(ws => ws.readyState === ws.OPEN),
    request: (type, payload, timeoutMs = 15_000, signal, windowId) => {
      if (signal?.aborted) return Promise.reject(signal.reason);
      const eligible = [...this.views].filter(([,v]) => !v.home && v.docId === payload.docId);
      const target = windowId ? [...this.views].find(([,v]) => v.windowId === windowId)?.[0]
        : type === "screenshot" && eligible.length ? (eligible.find(([,v]) => typeof payload.id === "string" && v.selection.includes(payload.id)) ?? eligible.at(-1))?.[0]
        : [...this.editors].at(-1);
      if (!target || target.readyState !== target.OPEN) return Promise.reject(new Error("no hay editor conectado"));
      if (this.pending.size >= MAX_PENDING_CAPTURES) return Promise.reject(new Error("hay demasiadas capturas pendientes; espera a que terminen"));
      const reqId = ++this.reqSeq;
      return new Promise((resolve, reject) => {
        const cancel = () => {
          if (!this.pending.delete(reqId)) return;
          clearTimeout(timer);
          if (target.readyState === target.OPEN) target.send(JSON.stringify({ type: "screenshot:cancel", reqId }));
          fail(new Error("Exportación cancelada"));
        };
        const fail = (error: Error) => { signal?.removeEventListener("abort", cancel); reject(error); };
        const done = (value: unknown) => { signal?.removeEventListener("abort", cancel); resolve(value); };
        const timer = setTimeout(() => {
          const stage = this.pending.get(reqId)?.stage;
          this.pending.delete(reqId);
          if ((type === "screenshot" || type === "pptx:scene" || type === "motion:export") && target.readyState === target.OPEN) target.send(JSON.stringify({ type: "screenshot:cancel", reqId }));
          fail(new Error(`el editor no respondió a "${type}" a tiempo (${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`}): ${stage ? "última etapa: " + stage : "puede estar en segundo plano u ocupado"}. Reintenta una vez; si vuelve a fallar, dilo en tu respuesta en vez de darlo por verificado`));
        }, timeoutMs);
        const timing = type === "screenshot" && payload.handoff === true ? {stage:"cola", since:performance.now(), times:{}} : {};
        this.pending.set(reqId, { target, resolve: done, reject: fail, timer, ...timing });
        signal?.addEventListener("abort", cancel, { once: true });
        target.send(JSON.stringify({ type, reqId, ...payload }), (err) => {
          if (!err || !this.pending.delete(reqId)) return;
          clearTimeout(timer);
          fail(err);
        });
      });
    },
  };

  captureStage(ws: WebSocket, reqId:number, stage:string) {
    const entry = this.pending.get(reqId);
    if (entry?.target !== ws || !["revisión","pintura","montaje","recursos","raster","respuesta"].includes(stage)) return;
    if (entry.times && entry.since !== undefined && entry.stage) {
      const now=performance.now();
      entry.times[entry.stage]=Math.round(now-entry.since);
      entry.since=now;
    }
    entry.stage = stage;
  }

  /** Spec 066 · F4-T4: ¿es el socket del renderer nativo del escritorio (`JAV_NATIVE_RENDERER_ID`)? */
  isNativeEditor(ws: WebSocket): boolean {
    return this.nativeEditors.has(ws);
  }

  add(ws: WebSocket, nativeRenderer = false) {
    this.windowIds.set(ws, randomUUID());
    this.editors.add(ws);
    if (nativeRenderer) this.nativeEditors.add(ws);
    this.threadUpdates.add(ws);
    this.clients.set(ws, { incremental: false, revision: null });
    // Una conexión nueva ve el catálogo vigente, también si la carpeta cambió desde fuera.
    this.invalidateCatalog();
  }

  remove(ws: WebSocket) {
    this.editors.delete(ws);
    this.views.delete(ws);
    this.nativeEditors.delete(ws);
    this.threadUpdates.remove(ws);
    this.humanPending.delete(ws);
    this.humans.remove(ws);
    this.clients.delete(ws);
    this.diagnosticCommits.delete(ws);
    if (!this.editors.size) this.published = null;
    for (const [id, entry] of this.pending) {
      if (entry.target !== ws) continue;
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(new Error("el editor se desconectó"));
    }
  }

  terminateAll() {
    this.terminated = true;
    if (this.catalogDelay) {
      clearTimeout(this.catalogDelay.timer);
      this.catalogDelay.resolve();
    }
    for (const ws of this.editors) ws.terminate();
  }

  subscribe(ws: WebSocket, protocol: number, scans?: number, timeline?: number) {
    const client = this.clients.get(ws);
    if (client && protocol === 1) {
      client.incremental = true;
      client.scans = scans === 1;
      client.timeline = client.scans && timeline === 1;
      if (!client.timeline) client.session = undefined;
      this.syncJournal(ws, client);
    }
  }

  /** Los editores previos reciben solo la lectura final compatible. */
  publishScan(entry: PresenceEntry, legacy?: PresenceEntry) {
    this.journal.presence(entry);
    const event = JSON.stringify({ type: "presence", entry });
    const prior = legacy && JSON.stringify({ type: "presence", entry: legacy });
    for (const [ws, client] of this.clients) {
      const data = client.scans ? event : prior;
      if (data) this.send(ws, data);
    }
  }

  /** El cliente perdió el hilo de revisiones: se le manda un snapshot. */
  resync(ws: WebSocket) {
    const client = this.clients.get(ws);
    if (client) { client.revision = null; client.session = undefined; }
    return this.sendDoc(ws, true);
  }

  /** Documento visible en la ventana de este socket (sin Inicio), para acciones humanas ligadas a la ventana. */
  visibleDocOf(ws: WebSocket): string | undefined {
    const view = this.views.get(ws);
    return view && !view.home ? view.docId : undefined;
  }

  /** El plan de imágenes se calculó sobre el árbol de esa revisión de la ventana de origen. */
  matchesPenTarget(ws: WebSocket, docId: string, page: string, revision?: number) {
    const view = this.views.get(ws);
    return this.clients.has(ws) && docId === this.store.active &&
      (!view || (!view.home && view.docId === docId && view.pageId === page)) &&
      (revision === undefined || (revision >= this.contentRevision && revision <= (this.clients.get(ws)?.revision ?? -1)));
  }

  /** Documento que este socket tiene delante: el del último snapshot o delta recibido, si sigue siendo el activo. */
  visibleDocument(ws: WebSocket): string | undefined {
    const docId = this.clients.get(ws)?.docId;
    return docId !== undefined && docId === this.store.active ? docId : undefined;
  }

  retrySave(ws: WebSocket, id: string, revision: number) {
    // Un cambio en la lista de otros proyectos puede haber adelantado la revisión del hub.
    if (id !== this.store.active || !Number.isSafeInteger(revision) || this.clients.get(ws)?.revision !== revision) return;
    this.store.retrySave(id);
  }

  /** Respuesta del editor a una petición del puente; solo vale si viene del editor al que se le pidió. */
  resolve(ws: WebSocket, msg: { reqId: number; ok: boolean; data?: unknown; error?: string }) {
    const entry = this.pending.get(msg.reqId);
    if (!entry || entry.target !== ws) return;
    if (entry.times && msg.data && typeof msg.data==="object") {
      this.captureStage(ws,msg.reqId,"respuesta");
      msg.data = {...msg.data,timingsMs:entry.times};
    }
    this.pending.delete(msg.reqId);
    clearTimeout(entry.timer);
    if (msg.ok) entry.resolve(msg.data);
    else entry.reject(new Error(msg.error ?? "error en el editor"));
  }

  broadcast(message: unknown) {
    if (!this.editors.size) return;
    const data = JSON.stringify(message);
    for (const ws of this.editors) this.send(ws, data);
  }

  send(ws: WebSocket, data: string): boolean {
    if (ws.readyState !== ws.OPEN) return false;
    if (ws.bufferedAmount > MAX_BUFFERED) {
      ws.terminate();
      return false;
    }
    ws.send(data);
    return true;
  }

  diagnosticOrigin(ws: WebSocket) { return this.windowIds.get(ws); }

  diagnosticStage(windowId: string, event: DiagnosticStage) {
    const ws = this.diagnosticSocket(windowId);
    if (!ws) return;
    if (event.phase === "stopped" && this.diagnosticCommits.get(ws)?.marker.commit.turnId === event.turnId) {
      this.diagnosticCommits.delete(ws);
    }
    this.send(ws, JSON.stringify({ type: "agent:diagnostic-stage", event }));
  }

  diagnosticCommit(windowId: string, event: CommittedEvent, record: (revision: number, documentKey: string) => DiagnosticCommit | undefined) {
    const ws = this.diagnosticSocket(windowId);
    if (!ws) return;
    const active = this.store.active === event.docId;
    const preferred = this.views.get(ws)?.pageId ?? (active ? this.store.activePage(event.docId) : "");
    const change = canvasChanges(event.prev, event.next, preferred);
    if (!change) return;
    const commit = record(this.revision, active ? this.diagnosticDocumentKey : randomUUID());
    if (!commit) return;
    const marker = { ...change, commit, pageKey: randomUUID(), headRevision: this.store.headRevision(event.docId), publishedMs: commit.elapsedMs };
    if (!active) {
      this.diagnosticUnavailable(ws, marker, "other-page");
      return;
    }
    const pending = this.diagnosticCommits.get(ws);
    if (pending) this.diagnosticUnavailable(ws, pending.marker, "superseded");
    this.diagnosticCommits.set(ws, { before: event.prev, after: event.next, docId: event.docId, marker, at: performance.now() });
  }

  private diagnosticSocket(id: string) {
    for (const ws of this.editors) if (this.windowIds.get(ws) === id) return ws;
  }

  private diagnosticUnavailable(ws: WebSocket, { commit, pageKey, headRevision }: DiagnosticDelta, status: FrameObservation) {
    this.send(ws, JSON.stringify({ type: "agent:diagnostic-commit", commit, pageKey, headRevision, status }));
  }

  /** Envía el documento activo: delta a quien lo admite y está al día con la base, snapshot al resto. */
  async sendDoc(ws?: WebSocket, forceSnapshot = false): Promise<void> {
    const { store } = this;
    const id = store.active;
    const revision = this.revision;
    let doc: JavDocument;
    try {
      doc = await store.get(id);
    } catch (error) {
      // Un activo dañado no deja al editor sin catálogo: se abre otro proyecto sano (salvo en una sesión IDE).
      await store.replaceUnreadableActive(id, error);
      return this.sendDoc(ws, forceSnapshot);
    }
    let catalog = await this.currentCatalog();
    const latest = await store.get(id);
    // Una apertura o edición puede terminar mientras se listan los documentos: nunca se publica un snapshot obsoleto.
    if (store.active !== id || this.revision !== revision || latest !== doc) {
      this.scheduleDoc();
      return;
    }
    catalog = this.catalogWith(catalog, id, doc);
    const documents = catalog.documents;
    const published = this.published;
    const saveStatus = store.saveStatus(id);
    const snapshots = new Map<string, string>();
    const deltas = new Map<boolean, string>();
    for (const target of ws ? [ws] : this.editors) {
      const client = this.clients.get(target);
      const pending = this.diagnosticCommits.get(target);
      if (pending) this.diagnosticCommits.delete(target);
      if (!client || (!forceSnapshot && client.revision === revision)) {
        if (pending) this.diagnosticUnavailable(target, pending.marker, "resync");
        continue;
      }
      let data: string;
      if (!forceSnapshot && client.incremental && published?.id === id && client.revision === published.revision && published.revision !== revision) {
        const withCatalog = client.catalog !== catalog.version;
        const message = { type: "doc:delta", id, baseRevision: published.revision, revision, saveStatus, delta: createDocumentDelta(published.doc, doc), ...(withCatalog && { documents }) };
        if (pending && pending.docId === id && pending.before === published.doc && pending.after === doc && pending.marker.commit.revision === revision) {
          data = JSON.stringify({ ...message, diagnostic: { ...pending.marker,
            publishedMs: pending.marker.commit.elapsedMs + Math.round(performance.now() - pending.at) } });
        } else {
          if (pending) this.diagnosticUnavailable(target, pending.marker, "superseded");
          data = deltas.get(withCatalog) ?? JSON.stringify(message);
          deltas.set(withCatalog, data);
        }
      } else {
        if (pending) this.diagnosticUnavailable(target, pending.marker, "resync");
        const peer = this.humans.get(target);
        const page = peer?.docId === id && typeof peer.pageId === 'string' && doc.pages.some(p => p.id === peer.pageId)
          ? peer.pageId : store.activePage(id);
        let snapshot = snapshots.get(page);
        if (snapshot === undefined) {
          snapshot = JSON.stringify({ type: 'doc', id, page, revision, saveStatus, doc, documents, activitySession: this.journal.session });
          snapshots.set(page, snapshot);
        }
        data = snapshot;
      }
      // El comprobante solo acompaña a la publicación original de esa revisión.
      // Un snapshot de reconexión o recuperación no prueba cuándo se vio el cambio.
      if (this.receipt && client.timeline && client.session === this.journal.session && !forceSnapshot &&
          client.revision !== null && client.revision < revision && this.receipt.proof.revision === revision) {
        data = data.slice(0, -1) + ',"receipt":' + JSON.stringify(this.receipt) + '}';
      }
      if (this.send(target, data)) {
        client.revision = revision;
        client.docId = id;
        client.catalog = catalog.version;
        this.syncJournal(target, client);
        // #24: aviso estructurado (id + causa cerrada o nombre), una vez por conexión; lo pintan Inicio y el editor.
        const notices: DamagedNotice[] = [];
        if (store.unavailable) notices.push({ kind: "unreadable", id: store.unavailable.id, cause: store.unavailable.cause });
        if (store.recovered && store.recovered.id === id) notices.push({ kind: "recovered", id: store.recovered.id, name: store.recovered.name });
        for (const notice of notices) {
          const key = damagedNoticeKey(notice);
          if (client.notified?.has(key)) continue;
          if (this.send(target, JSON.stringify({ type: "doc:notice", ...notice }))) (client.notified ??= new Set()).add(key);
        }
      }
    }
    if (this.editors.size && (!ws || !this.published)) this.published = { id, revision, doc };
  }

  /**
   * Publica ya `docId` y vuelve cuando este socket ha recibido su revisión de ahora u otra posterior (`true`).
   * Otras ediciones a la vez aplazan el envío; si pasa el plazo o se abre otro documento devuelve `false`: no se sabe qué ve esa ventana.
   */
  async publishTo(ws: WebSocket, docId: string, timeoutMs = 5_000): Promise<boolean> {
    const wanted = this.revision, limit = performance.now() + timeoutMs;
    const seen = () => { const c = this.clients.get(ws); return c?.docId === docId && (c.revision ?? -1) >= wanted; };
    while (!seen()) {
      const left = limit - performance.now();
      if (!this.clients.has(ws) || this.store.active !== docId || left <= 0) return false;
      const sent = this.sendDoc();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((done) => { timer = setTimeout(done, left); });
      // Si gana el plazo, el fallo tardío del envío ya no le importa a nadie.
      sent.catch(() => undefined);
      await Promise.race([sent, late]).finally(() => clearTimeout(timer));
      if (!seen()) await new Promise((next) => setTimeout(next, 5));
    }
    return true;
  }

  /** La secuencia del socket identifica lo que ve el editor; la revisión del almacén protege el GET. */
  async confirmDocument(ws: WebSocket, docId: string) {
    await this.sendDoc(ws);
    if (this.store.active !== docId || this.clients.get(ws)?.revision !== this.revision) {
      throw new Error("El documento cambió durante la confirmación. Vuelve a descargar el sitio.");
    }
    return { revision: this.store.headRevision(docId), sequence: this.revision };
  }

  private scheduleDoc() {
    if (this.scheduled || !this.editors.size) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.sendDoc().catch((err) => console.error("[jav] no se pudo enviar el documento:", err));
    });
  }
}
