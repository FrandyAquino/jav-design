/** Identidades opacas. documentKey identifica una instancia del documento, incluso tras reabrirlo. */
export interface DiagnosticTurn {
  ref: string;
  threadId: string;
  turnId: string;
  participantId: string;
}
export interface DiagnosticRevision { documentKey: string; revision: number }
/** Solo tras comprobar en el lienzo un cambio editable de esta llamada concreta. */
export interface DiagnosticFrame extends DiagnosticRevision { editableToolCallId: string }
export interface DiagnosticMutation extends DiagnosticTurn, DiagnosticRevision { toolCallId: string }

type ServerStage = 'turn-start' | 'provider-start' | 'first-text' | 'stopped';
export type DiagnosticCommit = DiagnosticMutation & { phase: 'commit'; clock: 'server'; elapsedMs: number };
export type DiagnosticEvent =
  | DiagnosticTurn & { phase: ServerStage; clock: 'server'; elapsedMs: number }
  | DiagnosticTurn & { phase: 'tool'; clock: 'server'; elapsedMs: number; toolCallId: string }
  | DiagnosticCommit
  | DiagnosticTurn & { phase: 'response-observed'; clock: 'editor'; elapsedMs: number }
  | DiagnosticMutation & { phase: 'received' | 'frame'; clock: 'editor'; elapsedMs: number };

const opaqueId = /^[A-Za-z0-9_-]{1,96}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toolId = /^[a-f0-9]{64}$/;
const matches = (value: unknown, pattern: RegExp) => typeof value === 'string' && pattern.test(value);

export function isDiagnosticTurn(turn: DiagnosticTurn) {
  return matches(turn.ref, uuid) && matches(turn.turnId, uuid) && matches(turn.threadId, opaqueId) && matches(turn.participantId, opaqueId);
}

/** Proyección explícita: un objeto de transporte puede contener datos adicionales. */
function project(e: DiagnosticEvent): DiagnosticEvent | undefined {
  if (!isDiagnosticTurn(e) || !Number.isSafeInteger(e.elapsedMs) || e.elapsedMs < 0) return;
  const turn = { ref: e.ref, threadId: e.threadId, turnId: e.turnId, participantId: e.participantId, elapsedMs: e.elapsedMs };
  switch (e.phase) {
    case 'turn-start': case 'provider-start': case 'first-text': case 'stopped':
      if (e.clock === 'server') return { ...turn, phase: e.phase, clock: 'server' };
      break;
    case 'response-observed':
      if (e.clock === 'editor') return { ...turn, phase: e.phase, clock: 'editor' };
      break;
    case 'tool':
      if (e.clock === 'server' && matches(e.toolCallId, toolId)) return { ...turn, phase: 'tool', clock: 'server', toolCallId: e.toolCallId };
      break;
    case 'commit': case 'received': case 'frame': {
      if (!matches(e.toolCallId, toolId) || !matches(e.documentKey, uuid) || !Number.isSafeInteger(e.revision) || e.revision < 0) return;
      const mutation = { ...turn, toolCallId: e.toolCallId, documentKey: e.documentKey, revision: e.revision };
      if (e.phase === 'commit') {
        if (e.clock === 'server') return { ...mutation, phase: 'commit', clock: 'server' };
      } else if (e.clock === 'editor') return { ...mutation, phase: e.phase, clock: 'editor' };
    }
  }
}

function eventKey(e: DiagnosticEvent) {
  // Los identificadores validados no contienen el separador.
  return [e.phase, e.ref, e.threadId, e.turnId, e.participantId, 'toolCallId' in e && e.toolCallId,
    'revision' in e && e.documentKey, 'revision' in e && e.revision].join('|');
}

/** Solo en memoria. Conserva la primera observación de cada hito en la ventana reciente. */
export class DiagnosticEvents {
  private readonly events = new Map<string, DiagnosticEvent>();

  record(input: DiagnosticEvent) {
    const event = project(input);
    if (!event) return;
    const key = eventKey(event);
    const prior = this.events.get(key);
    if (prior) return { ...prior };
    if (event.phase === 'frame' && !this.events.has(eventKey({ ...event, phase: 'received' }))) return;
    this.events.set(key, event);
    if (this.events.size > 200) this.events.delete(this.events.keys().next().value!);
    return { ...event };
  }

  snapshot(): DiagnosticEvent[] { return Array.from(this.events.values(), e => ({ ...e })); }
}
