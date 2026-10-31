/**
 * «Pedir variantes…» del menú contextual (spec 019): el canvas pide abrir el lanzador en Variantes sin pasar por
 * el store. Pub/sub mínimo. El menú cambia a la pestaña Agente justo después, así que `AgentChat` puede no estar
 * montado aún: la petición queda pendiente y la recibe el primero que se suscriba.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let pending = false;

/** Pide abrir una conversación nueva con el lanzador en Variantes y el foco en el texto. */
export function requestVariants(): void {
  if (listeners.size === 0) {
    pending = true;
    return;
  }
  for (const cb of [...listeners]) cb();
}

/** Se suscribe a las peticiones; si había una pendiente, la entrega ya. Devuelve la función para darse de baja. */
export function onVariantsRequest(cb: Listener): () => void {
  listeners.add(cb);
  if (pending) {
    pending = false;
    cb();
  }
  return () => {
    listeners.delete(cb);
  };
}
