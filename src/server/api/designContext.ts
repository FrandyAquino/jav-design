import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { DESIGN_LIMITS } from "../../core/agents/toolLimits.ts";
import { isChatCaller, signatureOf, signatureForms } from "../../core/agents/signature.ts";
import { isDescendant, locate } from "../../core/model/tree.ts";
import { treeIndex } from "../../core/model/treeIndex.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import { designComponents, MAX_DESIGN_COMPONENTS } from "../../core/handoff/componentMatch.ts";
import { codeConnectProblem, type CodeConnectDef } from "../../core/model/codeConnect.ts";
import { findResolved } from "../../core/render/resolve.ts";
import { responsiveRoot, profileAt } from "../../core/model/responsive.ts";
import { projectedFrame } from "../../core/handoff/designContext.ts";
import { RECEIPT_LIMITS, ReceiptInputSchema, receiptProblem, type ContextSummary, type ReceiptCoverage } from "../../core/handoff/receipts.ts";
import type { ReceiptStore } from "../handoff/receiptStore.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import type { IconResolver } from "../../core/render/iconSets.ts";
import type { DocStore } from "../storage/documents.ts";
import type { EditorBridge, RpcOptions } from "./rpc.ts";
import type { Exclusive } from "./docLocks.ts";
import type { Guards } from "./guards.ts";
import { designCapture, type CaptureTarget } from "./designCapture.ts";
import { boundedPayload, designCode, designPayload, handoffSource, type ContextPage, type Format } from "./designPayload.ts";

export const DESIGN_ABORT = Symbol("designAbort");
export const DESIGN_CLI = Symbol("designCli");
/**
 * Ruta autenticada del perfil MCP administrado que hace la llamada (cliente, alcance y lanzador), tomada de la prueba
 * firmada por el router. Es un símbolo: un parámetro JSON nunca puede fijarla. Sin ella, la llamada no es atribuible.
 */
export const DESIGN_CONSUMER = Symbol("designConsumer");
export interface ConsumerRoute { client: string; scope: string; launcher: string }
const sameRoute = (a?: ConsumerRoute, b?: ConsumerRoute) =>
  !!a && !!b && a.client === b.client && a.scope === b.scope && a.launcher === b.launcher;
/** Etiqueta acotada para el editor y el recibo: nunca el lanzador ni secretos. */
const routeLabel = (r: ConsumerRoute) => `${r.client}:${r.scope}`.slice(0, 160);

const id = z.string().min(1).max(256);
const query = z.strictObject({
  agent: z.string().optional(),
  chat: z.boolean().optional(),
  docId: id.optional(),
  page: id.optional(),
  id: id.optional(),
  format: z.enum(["react", "html", "structure"]).optional(),
  capture: z.boolean().optional(),
  viewportWidth: z.number().int().min(1).max(4000).optional(),
  contextId: z.string().uuid().optional(),
  cursor: z
    .string()
    .regex(/^[a-f0-9]{64}\.[0-9]{1,9}$/)
    .optional(),
  check: z.boolean().optional(),
  reference: z.boolean().optional(),
  assetId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  destination: z
    .string()
    .max(2048)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .optional(),
  inventory: z.boolean().optional(),
  bindings: z
    .array(z.strictObject({ id, mapping: z.custom<CodeConnectDef>((value) => !codeConnectProblem(value)).nullable() }))
    .max(MAX_DESIGN_COMPONENTS)
    .optional(),
  receipt: ReceiptInputSchema.optional(),
  /** Correlación de una ejecución de la CLI (referencia → recibo). Protegida por la misma firma; no es autoridad. */
  run: z.uuid().optional(),
});
type Params = Record<string, unknown> & { [DESIGN_ABORT]?: AbortSignal; [DESIGN_CLI]?: boolean; [DESIGN_CONSUMER]?: ConsumerRoute };
interface Ticket extends CaptureTarget {
  contextId: string;
  generation?: number;
  expires: number;
  agent: string;
  chat: boolean;
  format: Format;
  implicit: boolean;
  zone?: string;
  referenceGranted?: boolean;
  assetDestination?: string;
  /** Referencias servidas a la utilidad local: huella del PNG → ancho, y capas medidas. Solo ellas admiten recibo. */
  /** Por huella del PNG servido: ancho de vista, ejecución y cobertura real de esa referencia (acotada). */
  served?: Map<string, { viewport: number; run?: string; coverage: ReceiptCoverage }>;
  /** Ruta autenticada que creó el contexto; inmutable. Sin ella (MCP directo sin firma) el contexto no admite recibos. */
  owner?: ConsumerRoute;
}
interface Dependencies {
  store: DocStore;
  bridge: EditorBridge;
  guards: Guards;
  options: RpcOptions;
  exclusive: Exclusive;
  icons: (doc: JavDocument, roots: readonly JavNode[]) => Promise<IconResolver | undefined>;
  /** Preparación del frame (imágenes y fuentes). Inyectable para medir cuántas veces se ejecuta. */
  prepare?: typeof handoffSource;
  /** Reloj y temporizadores (inyectables en pruebas) para soltar lo caducado sin esperar otra petición. */
  clock?: DesignClock;
  /** Historial privado de recibos (U3). Sin él, la utilidad local no puede registrar comparaciones. */
  receipts?: ReceiptStore;
  /** Aviso sin contenido a los editores cuando cambia la entrega de un documento (contexto, referencia o recibo). */
  onHandoff?: (docId: string) => void;
}
export interface DesignClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
const systemClock: DesignClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
const stale = () => Error("El contexto cambió o caducó. Vuelve a consultar el frame.");

function choices(doc: JavDocument, ids: string[], zone?: string) {
  const candidates = new Map<string, { id: string; name: string; pageId: string }>();
  const index = treeIndex(doc);
  for (const key of ids.slice(0, 20)) {
    const item = locate(doc, key.split("/")[0]!);
    if (!item) continue;
    const page = item.page;
    let node: JavNode | undefined = item.node;
    while (node && candidates.size < 20) {
      if (node.type === "frame") candidates.set(node.id, { id: node.id, name: (node.name ?? node.id).slice(0, 80), pageId: page.id });
      if (zone === node.id) break;
      node = index.node(index.owner(node.id) ?? "");
    }
  }
  return [...candidates.values()];
}

export function createDesignContext({ store, bridge, guards, options, exclusive, icons, prepare = handoffSource, clock = systemClock, receipts, onHandoff }: Dependencies) {
  // Una sola entrega de recursos preparada a la vez: queda ligada al contexto y a la revisión,
  // así una exportación de N archivos prepara el frame una vez y una edición la invalida.
  let assetCache: { contextId: string; revision: string; files: ReturnType<typeof handoffSource>["files"] } | undefined;
  // Las continuaciones conservan únicamente JSON ya filtrado. Se descarta con su ticket.
  const tickets = new Map<string, Ticket>();
  const pages = new Map<string, ContextPage>();
  let cacheBytes = 0;
  const evict = (key: string) => {
    const page = pages.get(key);
    if (page) cacheBytes -= 2 * page.serialized.length;
    pages.delete(key);
  };
  const remember = (key: string, page: ContextPage) => {
    evict(key);
    cacheBytes += 2 * page.serialized.length;
    pages.set(key, page);
    while (cacheBytes > 32 * 1024 * 1024 && pages.size) evict(pages.keys().next().value!);
  };
  // #38: lo caducado (tickets, páginas y recursos preparados) se suelta con un temporizador que no retiene el proceso,
  // no en la siguiente petición, que puede no llegar nunca.
  let timer: unknown;
  let timerAt = Infinity;
  // Cerrar es definitivo: una consulta nueva o en curso no vuelve a guardar nada ni a programar el temporizador.
  let disposed = false;
  const alive = () => { if (disposed) throw Error("El contexto de diseño se cerró con el servidor."); };
  const purge = () => {
    const now = clock.now();
    for (const [key, value] of tickets)
      if (value.expires <= now) {
        tickets.delete(key);
        evict(key);
        if (assetCache?.contextId === key) assetCache = undefined;
      }
  };
  const schedule = () => {
    if (disposed) return;
    let next = Infinity;
    for (const value of tickets.values()) next = Math.min(next, value.expires);
    if (next === timerAt) return;
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    timerAt = next;
    if (next === Infinity) return;
    timer = clock.setTimeout(() => {
      timer = undefined;
      timerAt = Infinity;
      purge();
      schedule();
    }, Math.max(0, next - clock.now()));
    (timer as { unref?: () => void } | undefined)?.unref?.();
  };
  const handler = async (raw: Params) => {
    alive();
    try {
      const response = await respond(raw);
      alive();
      return response;
    } finally { schedule(); }
  };
  const respond = async (raw: Params) => {
    const checked = query.safeParse(raw);
    if (!checked.success) throw Error("Parámetros de contexto inválidos.");
    const p = checked.data;
    const agent = signatureOf(p),
      chat = isChatCaller(p, options.isChatAgent);
    const scope = options.editorContextOf?.(agent);
    const local = raw[DESIGN_CLI] === true && !chat;
    const route = raw[DESIGN_CONSUMER];
    const signal = raw[DESIGN_ABORT];
    signal?.throwIfAborted();
    purge();
    const previous = p.contextId ? tickets.get(p.contextId) : undefined;
    if (p.contextId && (!previous || previous.agent !== agent || previous.chat !== chat)) throw stale();
    // Un contexto con dueño autenticado solo lo continúa la misma ruta; la CLI firmada solo para sus operaciones
    // locales, que piden consentimiento nombrando a ese dueño. Los contextos sin dueño conservan el comportamiento previo.
    // `check` solo devuelve vigencia: la CLI lo usa para revalidar recursos y comparaciones antes de publicarlos.
    const cliOperation = !!(p.check || p.reference || p.assetId || p.inventory || p.bindings || p.receipt);
    if (previous?.owner && !sameRoute(previous.owner, route) && !(local && route?.client === "cli" && cliOperation)) throw stale();
    if ((p.check || p.reference || p.assetId || p.cursor || p.inventory || p.bindings || p.receipt) && !previous) throw stale();
    if ((p.reference || p.assetId || p.destination || p.inventory || p.bindings || p.receipt) && !local)
      throw Error("Usa la utilidad de exportación local.");
    if ([p.check, p.reference, p.assetId, p.cursor, p.inventory, p.bindings, p.receipt].filter(Boolean).length > 1)
      throw Error("Elige una sola operación.");
    if (
      previous &&
      ((p.id && previous.frameId !== p.id) ||
        (p.page && previous.pageId !== p.page) ||
        (p.docId && previous.docId !== p.docId) ||
        (p.format && p.format !== previous.format) ||
        (p.viewportWidth && p.viewportWidth !== previous.viewportWidth && !p.reference))
    )
      throw stale();
    const docId = previous?.docId ?? p.docId ?? scope?.docId ?? store.active;
    if (docId !== store.active || (scope && scope.docId !== docId)) throw stale();
    const canExport = () =>
      !guards.isReadOnly(agent) && (!chat || signatureForms(agent).every((a) => options.exportsAllowedOf?.(a) === true));
    const result = await exclusive(docId, async () => {
      alive();
      const doc = await store.get(docId);
      alive();
      if (store.active !== docId) throw stale();
      await guards.assertGroupDoc(agent, docId);
      const zone = guards.zoneFor(agent, docId)?.zoneId ?? (guards.groupDocFor(agent) ? scope?.selection[0] : undefined);
      if (previous && previous.zone !== zone) throw stale();
      if (guards.groupDocFor(agent) && !zone) throw Error("No hay una zona vigente para este agente.");
      const views = bridge.views?.().filter((v) => v.docId === docId && !v.home) ?? [];
      const explicit = previous?.frameId ?? p.id;
      const selected = views.filter((v) => v.selection.length);
      const matches = explicit ? selected.filter((v) => v.selection.includes(explicit)) : [];
      const bound = previous?.windowId ?? scope?.windowId;
      const view = bound
        ? views.find((v) => v.windowId === bound)
        : matches.length === 1
          ? matches[0]
          : selected.length === 1
            ? selected[0]
            : views.length === 1
              ? views[0]
              : undefined;
      if (bound && (!view || (previous?.implicit && previous.generation !== view.generation))) throw stale();
      if (!explicit && !scope && !zone && selected.length > 1) {
        return {
          failure: {
            status: "ambiguous",
            candidates: choices(
              doc,
              selected.flatMap((v) => v.selection),
            ),
          },
        };
      }
      const ids = explicit
        ? [explicit]
        : zone
          ? [zone]
          : (scope?.selection ?? view?.selection ?? (bridge.views ? [] : store.selection));
      const frameId = ids.length === 1 ? ids[0] : undefined;
      const found = frameId && locate(doc, frameId.split("/")[0]!);
      const frame = frameId && findResolved(doc, frameId);
      if (zone) {
        const owner = locate(doc, zone);
        if (!owner) throw stale();
        if (found && found.node.id !== zone && !isDescendant(owner.node, found.node.id))
          throw Error("El frame está fuera de la zona del agente.");
      }
      if (previous && (!found || !frame || frame.type !== "frame")) throw stale();
      if (!found || !frame || frame.type !== "frame" || !frameId) {
        return { failure: { status: ids.length > 1 ? "ambiguous" : "selection_required", candidates: choices(doc, ids, zone) } };
      }
      const pageId = found.page.id;
      if ((p.page && p.page !== pageId) || (!explicit && (scope?.pageId ?? view?.pageId ?? pageId) !== pageId))
        throw Error("El frame no pertenece a la página solicitada.");
      const viewportWidth = p.viewportWidth ?? previous?.viewportWidth;
      if (viewportWidth && !responsiveRoot(doc, frameId) && typeof frame.width === "number" && frame.width !== viewportWidth)
        throw Error("El frame es fijo. Usa su ancho de diseño.");
      const format = previous?.format ?? (canExport() ? (p.format ?? "react") : "structure");
      if (format !== "structure" && !canExport()) throw stale();
      const ticket: Ticket = previous ?? {
        contextId: randomUUID(),
        agent,
        chat,
        ...(route && !chat && { owner: Object.freeze({ client: route.client, scope: route.scope, launcher: route.launcher }) }),
        format,
        implicit: !explicit && !zone && !scope,
        zone,
        docId,
        pageId,
        frameId,
        revision: store.headRevision(docId),
        expires: clock.now() + DESIGN_LIMITS.ttlMs,
        windowId: view?.windowId,
        generation: view?.generation,
        viewportWidth,
      };
      if (ticket.revision !== store.headRevision(docId) || ticket.pageId !== pageId) throw stale();
      return { doc, frame, ticket, viewportWidth };
    });
    if ("failure" in result) return result.failure;
    const { doc, frame, ticket, viewportWidth } = result;
    const { contextId, frameId, pageId, revision, format, windowId, generation } = ticket;
    const verify = () => {
      signal?.throwIfAborted();
      const views = bridge.views?.() ?? [];
      if (
        store.active !== docId ||
        store.headRevision(docId) !== revision ||
        ticket.expires <= clock.now() ||
        (windowId &&
          !views.some(
            (v) => v.windowId === windowId && !v.home && (!ticket.implicit || v.generation === generation) && v.docId === docId,
          )) ||
        (ticket.implicit && views.filter((v) => !v.home && v.docId === docId && v.selection.length).length > 1) ||
        (ticket.zone && (guards.zoneFor(agent, docId)?.zoneId ?? options.editorContextOf?.(agent)?.selection[0]) !== ticket.zone) ||
        (format !== "structure" && !canExport())
      )
        throw stale();
    };
    verify();
    if (p.check) return { status: "current", revision, contextId };
    if (p.receipt) {
      const input = p.receipt;
      // Conocer el contextId no basta: hace falta el consentimiento vigente y una referencia que este servidor entregó.
      if (!receipts) throw Error("Este servidor no registra comparaciones.");
      if (!ticket.owner)
        throw Error("Este contexto no tiene un consumidor autenticado y no admite recibos. Vuelve a leer el frame desde un cliente MCP administrado.");
      if (route?.client !== "cli") throw Error("Usa la utilidad de exportación local.");
      const served = ticket.served?.get(input.referenceSha256);
      if (!ticket.referenceGranted || !served || served.viewport !== input.viewportWidth)
        throw Error("La comparación no corresponde a una referencia autorizada de este contexto.");
      if (!served.run || served.run !== p.run)
        throw Error("La comparación no procede de la ejecución que obtuvo la referencia. Repite jav handoff compare.");
      const incoherent = receiptProblem(input, served.coverage);
      if (incoherent) throw Error(incoherent);
      const { referenceSha256, actualSha256, ...summary } = input;
      const saved = await receipts.record({
        ...summary, docId, frameId, revision, contextId, consumer: routeLabel(ticket.owner), check: "visual",
        artifact: actualSha256 ?? referenceSha256,
      });
      onHandoff?.(docId);
      return { status: "recorded", receiptId: saved.id, revision };
    }
    const authorize = async (destination?: string) => {
      if (!windowId || !local || !canExport()) throw Error("Se requiere autorización en el editor de Jav.");
      const accepted = await bridge.request(
        "handoff:consent",
        {
          frameId,
          docId,
          revision,
          name: (frame.name ?? frameId).slice(0, 120),
          destination,
          // La persona autoriza el contexto de este consumidor concreto (o ve que no es atribuible).
          owner: ticket.owner ? routeLabel(ticket.owner) : null,
          expires: ticket.expires,
        },
        45_000,
        signal,
        windowId,
      );
      verify();
      if (accepted !== true) throw Error("La persona no autorizó esta exportación.");
    };
    const identity = {
      version: 1,
      contextId,
      docId,
      pageId,
      frameId,
      revision,
      viewportWidth,
      profile: responsiveRoot(doc, frameId) ? (viewportWidth ? profileAt(viewportWidth) : "base") : "fixed",
    };
    if (p.reference) {
      if (format === "structure") throw Error("La referencia requiere un contexto con exportación.");
      if (!ticket.referenceGranted) {
        await authorize();
        ticket.referenceGranted = true;
        onHandoff?.(docId);
      }
      const { image, reference } = await designCapture(bridge, doc, frame, { ...ticket, viewportWidth }, true, signal);
      verify();
      if (!reference) throw Error("Referencia no disponible.");
      const served = (ticket.served ??= new Map());
      if (served.size >= 8) served.delete(served.keys().next().value!);
      // Misma cuenta que `compareDesign` (`fits`): el PNG mide round(ancho·escala) × round(alto·escala).
      const coverage: ReceiptCoverage = {
        pixels: Math.round(reference.width * reference.scale) * Math.round(reference.height * reference.scale),
        regions: reference.regions.length,
        names: new Set(reference.regions.slice(0, 256).map((r) => r.name)),
        size: { width: reference.width, height: reference.height },
      };
      served.set(createHash("sha256").update(Buffer.from(image, "base64")).digest("hex"), {
        viewport: reference.viewportWidth, ...(p.run && { run: p.run }), coverage,
      });
      return { image, reference: { ...reference, contextId } };
    }
    const projected = () => projectedFrame(doc, frame, frameId, viewportWidth);
    const page = p.cursor ? pages.get(contextId) : undefined;
    const header = { ...identity, format, codeAllowed: canExport() };
    if (p.cursor && page)
      return boundedPayload({ ...header, status: "ok", capture: { status: "omitted" } }, {}, () => {}, p.cursor, page);
    if (p.assetId) {
      if (format === "structure") throw Error("El contexto no permite exportar recursos.");
      if (assetCache && (assetCache.contextId !== contextId || assetCache.revision !== revision)) assetCache = undefined;
      alive();
      const cache = (assetCache ??= { contextId, revision, files: prepare(doc, projected(), pageId).files });
      const file = [...cache.files.values()].find((f) => f.meta.id === p.assetId);
      if (!file) throw Error("El recurso no pertenece al frame.");
      if (!p.destination) throw Error("Falta el destino de los recursos.");
      if (ticket.assetDestination !== p.destination) {
        await authorize(p.destination);
        ticket.assetDestination = p.destination;
      }
      verify();
      return file;
    }
    const source = prepare(doc, projected(), pageId);
    if (p.inventory || p.bindings) {
      if (format !== "react") throw Error("Se requiere un contexto React con permiso de exportación.");
      const candidates = designComponents(source.clean, source.clean.pages[0]!.children[0]!);
      if (p.inventory) return { components: candidates, contextId };
      // Los vínculos sugeridos no pasan por operaciones ni alteran el documento ni su historial.
      source.clean = cloneDocumentData(source.clean);
      const allowed = new Map(candidates.map((c) => [c.id, c]));
      for (const entry of p.bindings!) {
        const candidate = allowed.get(entry.id),
          target = locate(source.clean, entry.id)?.node;
        if (!candidate || !target || (entry.mapping && candidate.reasons?.length))
          throw Error("Conexión incompatible o fuera del frame.");
        allowed.delete(entry.id);
        if (entry.mapping) target.codeConnect = entry.mapping;
        else delete target.codeConnect;
      }
      const { code, assets, resourceWarnings, dependencies } = designCode(source, format, await icons(source.clean, [frame]));
      verify();
      return { ...identity, code, assets, resourceWarnings, dependencies };
    }
    const payload = designPayload(source, format, format === "structure" ? undefined : await icons(source.clean, [frame]));
    let capture: Record<string, unknown> = { status: "omitted" };
    let image: string | undefined;
    if (p.capture !== false && !p.cursor) {
      try {
        const shot = await designCapture(bridge, doc, frame, ticket, false, signal);
        capture = shot.capture;
        image = shot.image;
      } catch (error) {
        capture = { status: "unavailable", reason: error instanceof Error ? error.message.slice(0, 240) : "No se pudo capturar." };
      }
    }
    verify();
    const response = boundedPayload(
      { ...header, capture, status: capture.status === "unavailable" ? "partial" : "ok" },
      payload,
      (part) => { alive(); remember(contextId, part); },
      p.cursor,
    );
    if (!previous) {
      if (tickets.size >= DESIGN_LIMITS.tickets) {
        const oldest = tickets.keys().next().value!;
        tickets.delete(oldest);
        evict(oldest);
      }
      alive();
      tickets.set(contextId, ticket);
      onHandoff?.(docId);
    }
    return { ...response, ...(image && { image }) };
  };
  return Object.assign(handler, {
    /** Cierre del servidor: suelta todo y cancela el temporizador. */
    dispose() {
      disposed = true;
      if (timer !== undefined) clock.clearTimeout(timer);
      timer = undefined;
      timerAt = Infinity;
      tickets.clear();
      for (const key of [...pages.keys()]) evict(key);
      assetCache = undefined;
    },
    /** Contextos vigentes de un frame para el editor (U3): sin id ni contenido. */
    contextsFor(docId: string, frameId: string): ContextSummary[] {
      purge();
      const now = clock.now();
      return [...tickets.values()]
        .filter((t) => t.docId === docId && t.frameId === frameId && t.expires > now)
        .slice(-RECEIPT_LIMITS.contexts)
        .map((t) => ({ format: t.format, revision: t.revision, expires: t.expires, referenceGranted: t.referenceGranted === true, consumer: t.owner ? routeLabel(t.owner) : null }));
    },
    /** Cuánto retiene (pruebas): número de tickets y páginas, y si hay recursos preparados. */
    held: () => ({ tickets: tickets.size, pages: pages.size, assets: assetCache !== undefined }),
  });
}
