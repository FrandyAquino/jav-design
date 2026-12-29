/**
 * Empujones con flechas enviados y aún sin eco del documento. Cada empujón es un `update` con la posición ABSOLUTA
 * (`x`, `y`): si las repeticiones llegan juntas (hilo principal ocupado, repetición rápida del sistema), todas leían la
 * misma posición confirmada y escribían el mismo valor. Se perdían pulsaciones y los ⌘Z siguientes no deshacían nada
 * visible. Aquí se recuerda la posición esperada de cada capa hasta que el documento la confirma, para que la
 * siguiente pulsación parta de ella. Puro: el estado lo guarda quien llama.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface NudgeTrack {
  readonly docId: string;
  /** Momento del último empujón (ms): pasado `NUDGE_TRACK_MS` sin eco, manda el documento. */
  readonly at: number;
  /** Posición esperada por capa tras el último empujón enviado. */
  readonly expected: Readonly<Record<string, Point>>;
  /**
   * Posiciones por las que puede pasar el documento mientras llegan los ecos: la de partida y cada una enviada. Si el
   * documento está en otra (⌘Z, otro participante, un agente), lo pendiente ya no vale y manda el documento.
   */
  readonly chain: Readonly<Record<string, readonly Point[]>>;
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const fresh = (track: NudgeTrack | null, docId: string, now: number): track is NudgeTrack =>
  !!track && track.docId === docId && now - track.at < NUDGE_TRACK_MS;

/** Cuánto se espera el eco antes de volver a fiarse solo del documento (un lote rechazado no deja nada colgado). */
export const NUDGE_TRACK_MS = 2000;

/**
 * Posición de partida de la capa para el siguiente empujón: la esperada si sigue pendiente (mismo documento, a
 * tiempo, y el documento aún no la refleja); si no, la confirmada.
 */
export function nudgeBase(track: NudgeTrack | null, docId: string, id: string, confirmed: Point, now: number): Point {
  if (!fresh(track, docId, now)) return confirmed;
  const want = track.expected[id];
  if (!want || same(want, confirmed) || !track.chain[id]?.some((p) => same(p, confirmed))) return confirmed;
  return want;
}

/** Registra las posiciones enviadas (las de otras capas pendientes del mismo documento se conservan). */
export function recordNudge(
  track: NudgeTrack | null,
  docId: string,
  sent: Readonly<Record<string, { from: Point; to: Point }>>,
  now: number,
): NudgeTrack {
  const keep = fresh(track, docId, now) ? track : null;
  const expected: Record<string, Point> = { ...keep?.expected };
  const chain: Record<string, readonly Point[]> = { ...keep?.chain };
  for (const [id, { from, to }] of Object.entries(sent)) {
    // Si se partió de la posición confirmada (cadena rota o nueva), la cadena empieza de nuevo ahí.
    const prev = keep?.expected[id] && same(keep.expected[id]!, from) ? chain[id] ?? [from] : [from];
    expected[id] = to;
    chain[id] = [...prev, to];
  }
  return { docId, at: now, expected, chain };
}

/**
 * Al llegar cada revisión: las capas cuyo documento ya refleja su último empujón dejan de estar pendientes (un ⌘Z
 * posterior que vuelva a una posición de la cadena no debe revivirlo). Sin pendientes, `null`.
 */
export function settleNudge(track: NudgeTrack | null, docId: string, confirmed: (id: string) => Point | null): NudgeTrack | null {
  if (!track) return null;
  if (track.docId !== docId) return null;
  const expected: Record<string, Point> = {};
  const chain: Record<string, readonly Point[]> = {};
  for (const [id, want] of Object.entries(track.expected)) {
    const now = confirmed(id);
    if (!now || same(now, want)) continue;
    expected[id] = want;
    chain[id] = track.chain[id] ?? [];
  }
  return Object.keys(expected).length ? { ...track, expected, chain } : null;
}
