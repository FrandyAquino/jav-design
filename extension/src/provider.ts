/**
 * Editor personalizado de `.jav` (contrato `CustomEditorProvider`).
 *
 * - Fuente de verdad mientras está abierto: el servidor de la sesión del documento (`Session`). Guardar, guardar
 *   como y copia de seguridad piden una instantánea en memoria (consistente, bajo el candado del documento), nunca
 *   leen el archivo temporal con su guardado diferido ni dependen de que haya un webview vivo.
 * - Deshacer/rehacer los lleva el canvas (su propia pila en el servidor, ⌘Z dentro del editor). Por eso los cambios
 *   se notifican como `CustomDocumentContentChangeEvent` (solo «sucio»), no como ediciones con undo del IDE: el IDE
 *   no podría deshacer de forma veraz lo que hizo un agente o el propio canvas.
 * - Varias vistas del mismo documento comparten sesión (se sincronizan por el WS del servidor); documentos
 *   distintos nunca comparten servidor.
 * - Historial y versiones: la sesión los guarda en la carpeta privada del documento (clave = huella de su URI
 *   canónica, `durableHistory.ts`), así sobreviven a cerrar y reabrir. Otro archivo (guardar como, copia, nuevo) es
 *   otra clave. Si otra ventana tiene abierto el mismo archivo, esta abre con historial solo de la sesión y lo avisa.
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { documentIdentity, historyKey } from "./durableHistory.ts";
import { shellHtml } from "./html.ts";
import { parseWebviewMessage, unionOrigins } from "./protocol.ts";
import { MAX_DOC_BYTES, Session, type ReplaceResult, type SessionPaths } from "./session.ts";

export const VIEW_TYPE = "javDesign.canvas";
/** Sesiones (servidores) a la vez: cada una es un proceso Node y un Chrome potencial. */
export const MAX_SESSIONS = 6;

const token = () => randomBytes(24).toString("base64url");

interface View {
  panel: vscode.WebviewPanel;
  token: string;
  origins: string[];
  rejected: number;
}

export class JavDocument implements vscode.CustomDocument {
  readonly views = new Set<View>();
  dirty = false;
  /** Texto que escribimos nosotros (guardar) o que recargamos: su eco en el vigilante no es un cambio externo. */
  lastWritten: string | null = null;
  /** Revisión del último cambio que ensucia (los del propio puente no cuentan). */
  private lastChange = -1;
  private warnedExternal = false;
  /** Guardados en curso sobre el propio archivo: una lectura externa que se cruza con uno se descarta. */
  private writing = 0;
  private ownWrites = 0;
  /** Avisos del vigilante: cada uno invalida a los anteriores (solo cuenta el contenido más reciente). */
  private externalSeq = 0;
  /** Las recargas van en serie: nunca dos `replace` externos a la vez ni una lectura vieja después de una nueva. */
  private externalRun: Promise<void> = Promise.resolve();
  private disposables: vscode.Disposable[] = [];
  private disposed = false;

  constructor(
    readonly uri: vscode.Uri,
    readonly session: Session,
    private onChange: (doc: JavDocument) => void,
    private onDisposed: (doc: JavDocument) => void,
    restoredFromBackup: boolean,
    output: vscode.OutputChannel,
  ) {
    this.dirty = restoredFromBackup;
    session.on("changed", (event: { own: boolean; revision: string }) => {
      if (event.own) return;
      this.lastChange = Math.max(this.lastChange, revisionNumber(event.revision));
      this.dirty = true;
      this.onChange(this);
    });
    session.on("exit", () => {
      if (this.disposed) return;
      output.appendLine(`[jav] el servidor de ${uri.path.split("/").pop()} se detuvo`);
      for (const view of this.views) void view.panel.webview.postMessage({ type: "error", token: view.token, message: "El servidor de este documento se detuvo. Cierra y vuelve a abrir el archivo (los cambios sin guardar tienen copia de seguridad del IDE)." });
    });
    // Cambios del archivo hechos fuera: sin cambios propios, se recarga; con ellos, se avisa y no se pisa nada.
    if (uri.scheme === "file") {
      const dir = vscode.Uri.joinPath(uri, "..");
      const name = uri.path.split("/").pop()!;
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, name), true, false, true);
      watcher.onDidChange(() => void this.externalChange());
      this.disposables.push(watcher);
    }
  }

  /** Aviso del vigilante (o de pruebas): encola una recarga; la promesa termina cuando esa recarga se decidió. */
  externalChange(): Promise<void> {
    const seq = ++this.externalSeq;
    const run = this.externalRun.then(() => this.reloadExternal(seq));
    this.externalRun = run.catch(() => {});
    return run;
  }

  /** ¿Sigue valiendo la recarga `seq`? Otro aviso, un guardado propio o cerrar la invalidan. */
  private current(seq: number, writes: number): boolean {
    return !this.disposed && seq === this.externalSeq && writes === this.ownWrites && this.writing === 0;
  }

  /**
   * Recarga automática tras un cambio externo, solo con el documento limpio. La revisión limpia se pide al servidor
   * (`status`): el canal IPC es ordenado, así que al llegar la respuesta ya se procesaron todos los `changed`
   * anteriores y `dirty` está al día. El servidor compara esa revisión **bajo el candado**: si otra vista o un
   * agente editó entretanto, responde `stale`, no sustituye nada y aquí se marca sucio y se avisa.
   */
  private async reloadExternal(seq: number) {
    const writes = this.ownWrites;
    if (!this.current(seq, writes)) return;
    let text: string;
    try {
      text = await readText(this.uri);
    } catch {
      return;
    }
    if (!this.current(seq, writes) || text === this.lastWritten) return;
    if (this.dirty) return this.warnConflict();
    let expected: string;
    try {
      expected = (await this.session.status()).revision;
    } catch (err) {
      void vscode.window.showWarningMessage(`No se pudo recargar el archivo cambiado: ${message(err)}`);
      return;
    }
    if (!this.current(seq, writes)) return;
    if (this.dirty) return this.warnConflict();
    let result: ReplaceResult;
    try {
      result = await this.session.replace(text, "external", expected);
    } catch (err) {
      void vscode.window.showWarningMessage(`No se pudo recargar el archivo cambiado: ${message(err)}`);
      return;
    }
    if (this.disposed) return;
    if (result.stale) {
      // Lo vivo ya no es lo que había en disco: se conserva, se marca sucio y la persona decide (guardar o revertir).
      this.dirty = true;
      this.onChange(this);
      return this.warnConflict();
    }
    this.lastWritten = text;
    // Un cambio confirmado después de la recarga sigue contando como sucio.
    this.dirty = this.lastChange > revisionNumber(result.revision);
  }

  private warnConflict() {
    if (this.warnedExternal) return;
    this.warnedExternal = true;
    void vscode.window.showWarningMessage(
      `«${this.uri.path.split("/").pop()}» cambió en disco y aquí hay cambios sin guardar. Guardar lo sobrescribirá; «Revertir archivo» carga la versión del disco.`,
    );
  }

  /** Guardado propio en curso: lo que el vigilante lea mientras tanto no es un cambio externo. */
  beginWrite() {
    this.writing++;
    this.ownWrites++;
  }

  endWrite() {
    this.writing = Math.max(0, this.writing - 1);
  }

  /**
   * `revision`: la de la instantánea guardada (o la del commit de revertir); un cambio llegado después sigue contando
   * como sucio. Nunca se limpia por un evento `own` del puente.
   */
  markSaved(text: string, revision: string | null) {
    this.dirty = revision !== null && this.lastChange > revisionNumber(revision);
    this.warnedExternal = false;
    this.lastWritten = text;
  }

  /** Orígenes de todas las vistas abiertas → `frame-ancestors` del servidor. */
  async syncFrames() {
    await this.session.allowFrame(unionOrigins([...this.views].map((v) => v.origins)));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const d of this.disposables) d.dispose();
    this.onDisposed(this);
    void this.session.dispose();
  }
}

/** `epoch-N` → N (el epoch es fijo durante la vida del servidor de la sesión). */
export function revisionNumber(revision: string): number {
  const n = Number(revision.slice(revision.lastIndexOf("-") + 1));
  return Number.isFinite(n) ? n : -1;
}

export async function readText(uri: vscode.Uri): Promise<string> {
  const stat = await vscode.workspace.fs.stat(uri);
  if (stat.size > MAX_DOC_BYTES) throw new Error("el documento es demasiado grande (máx. 50 MB)");
  const bytes = await vscode.workspace.fs.readFile(uri);
  if (bytes.byteLength > MAX_DOC_BYTES) throw new Error("el documento es demasiado grande (máx. 50 MB)");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export class JavEditorProvider implements vscode.CustomEditorProvider<JavDocument> {
  private readonly changes = new vscode.EventEmitter<vscode.CustomDocumentContentChangeEvent<JavDocument>>();
  readonly onDidChangeCustomDocument = this.changes.event;
  readonly documents = new Set<JavDocument>();
  private starting = 0;
  /** Mensajes rechazados del webview (pruebas y diagnóstico; nunca su contenido). */
  rejectedMessages = 0;

  constructor(
    private paths: SessionPaths,
    private output: vscode.OutputChannel,
  ) {}

  async openCustomDocument(uri: vscode.Uri, context: vscode.CustomDocumentOpenContext, token: vscode.CancellationToken): Promise<JavDocument> {
    if (this.documents.size + this.starting >= MAX_SESSIONS) {
      throw new Error(`Hay demasiados documentos de Jav Design abiertos (máx. ${MAX_SESSIONS}). Cierra alguno y vuelve a intentarlo.`);
    }
    this.starting++;
    const abort = new AbortController();
    const cancel = token.onCancellationRequested(() => abort.abort());
    try {
      const source = context.backupId ? vscode.Uri.parse(context.backupId) : uri;
      const text = await readText(source);
      // La identidad es la del documento (`uri`), también al restaurar una copia de hot exit.
      const identity = await documentIdentity(uri);
      const session = await Session.start(this.paths, text, abort.signal, identity ? { historyKey: historyKey(identity) } : {});
      if (token.isCancellationRequested) {
        await session.dispose();
        throw new vscode.CancellationError();
      }
      // El texto del archivo debe abrirse de verdad (no basta con arrancar): si no es un `.jav` válido, falla aquí.
      try {
        await session.snapshot();
      } catch (err) {
        await session.dispose();
        throw new Error(`No se puede abrir como documento de Jav Design: ${message(err)}`);
      }
      if (session.historyMode === "busy") {
        const name = uri.path.split("/").pop();
        this.output.appendLine(`[jav] historial de ${name} en uso por otra ventana: solo de esta sesión`);
        void vscode.window.showWarningMessage(
          `«${name}» ya está abierto en Jav Design en otra ventana. Aquí el historial y las versiones solo durarán mientras esté abierto; ciérralo allí y vuelve a abrirlo para conservarlos.`,
        );
      }
      const doc = new JavDocument(uri, session, (d) => this.changes.fire({ document: d }), (d) => this.documents.delete(d), !!context.backupId, this.output);
      if (!context.backupId) doc.lastWritten = text;
      this.documents.add(doc);
      return doc;
    } finally {
      cancel.dispose();
      this.starting--;
    }
  }

  async resolveCustomEditor(document: JavDocument, panel: vscode.WebviewPanel): Promise<void> {
    const view: View = { panel, token: token(), origins: [], rejected: 0 };
    document.views.add(view);
    panel.webview.options = { enableScripts: true, enableForms: false, enableCommandUris: false, localResourceRoots: [] };
    panel.webview.html = shellHtml({ port: document.session.port, nonce: token(), token: view.token, title: document.uri.path.split("/").pop() ?? "Jav Design" });
    const sub = panel.webview.onDidReceiveMessage(async (raw: unknown) => {
      const parsed = parseWebviewMessage(raw, view.token);
      if (!parsed.ok) {
        view.rejected++;
        this.rejectedMessages++;
        this.output.appendLine(`[jav] mensaje del webview rechazado (${parsed.reason})`);
        return;
      }
      const msg = parsed.message;
      if (msg.type === "ready") {
        // Una vez por vista: un segundo `ready` no cambia orígenes ya autorizados. Un `ready` que llega con la vista
        // ya cerrada (o tras cerrarse mientras se autorizaba) no autoriza ni carga nada.
        if (view.origins.length || !document.views.has(view)) return;
        view.origins = msg.origins;
        try {
          await document.syncFrames();
          if (!document.views.has(view)) return;
          await panel.webview.postMessage({ type: "load", token: view.token });
        } catch (err) {
          if (!document.views.has(view)) return;
          await panel.webview.postMessage({ type: "error", token: view.token, message: `No se pudo abrir el canvas: ${message(err)}` }).then(undefined, () => {});
        }
      } else if (msg.type === "save") {
        if (panel.active) await vscode.commands.executeCommand("workbench.action.files.save");
      } else {
        this.output.appendLine("[jav] el marco del editor no cargó");
      }
    });
    panel.onDidDispose(() => {
      sub.dispose();
      document.views.delete(view);
      if (document.session.running) void document.syncFrames().catch(() => {});
    });
  }

  /** Simula un mensaje del webview (solo pruebas): pasa por la misma validación. */
  deliverForTest(document: JavDocument, raw: unknown): boolean {
    const view = [...document.views][0];
    if (!view) return false;
    const parsed = parseWebviewMessage(raw, view.token);
    if (!parsed.ok) this.rejectedMessages++;
    return parsed.ok;
  }

  private async writeSnapshot(document: JavDocument, target: vscode.Uri): Promise<{ text: string; revision: string }> {
    const snap = await document.session.snapshot();
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(snap.text));
    return snap;
  }

  /**
   * Guardar: la instantánea lleva su revisión; lo editado después (aunque llegue mientras se escribe) sigue sucio.
   * Mientras se escribe, el vigilante no trata el archivo como cambio externo.
   */
  async saveCustomDocument(document: JavDocument): Promise<void> {
    document.beginWrite();
    try {
      const { text, revision } = await this.writeSnapshot(document, document.uri);
      document.markSaved(text, revision);
    } finally {
      document.endWrite();
    }
  }

  async saveCustomDocumentAs(document: JavDocument, destination: vscode.Uri): Promise<void> {
    // El documento abierto sigue ligado a su archivo; el IDE abre el destino como documento nuevo.
    await this.writeSnapshot(document, destination);
  }

  /**
   * Revertir es una orden explícita: descarta lo no guardado (sin `expectedRevision`). Lo que se edite después del
   * commit de revertir sigue contando como sucio.
   */
  async revertCustomDocument(document: JavDocument): Promise<void> {
    const text = await readText(document.uri);
    const result = await document.session.replace(text, "revert");
    document.markSaved(text, result.revision);
  }

  async backupCustomDocument(document: JavDocument, context: vscode.CustomDocumentBackupContext): Promise<vscode.CustomDocumentBackup> {
    await this.writeSnapshot(document, context.destination);
    return {
      id: context.destination.toString(),
      delete: () => void vscode.workspace.fs.delete(context.destination).then(undefined, () => {}),
    };
  }

  async disposeAll() {
    await Promise.all([...this.documents].map((d) => d.session.dispose()));
  }
}
