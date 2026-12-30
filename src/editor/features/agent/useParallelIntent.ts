import { useEffect, useMemo, useRef } from "react";
import type { LaunchDraft } from "./launchModel.ts";
import { parallelIntent } from "./parallelIntent.ts";
import type { useGroupLaunch } from "./useGroupLaunch.ts";

/** La persona quitó lo preparado para el texto actual. Fuera del componente: pasar por «Actividad» desmonta el compositor. */
let dismissed = false;

/**
 * Aplica al compositor lo que el texto pide en paralelo. Lo preparado así (`fromText`) se deshace solo al borrar la
 * petición y la persona manda: si lo quita (chip o Esc) no vuelve a salir con ese texto, y si toca el lanzador pasa a
 * ser suyo. Con `ask` (plan previo) o si el texto no es claro solo se ofrece: Intro nunca lanza algo que no se pidió.
 */
export function useParallelIntent(o: {
  text: string;
  multi: LaunchDraft | null;
  setMulti: (draft: LaunchDraft | null) => void;
  group: ReturnType<typeof useGroupLaunch>;
  thread: boolean;
  blocked: boolean;
  ask: boolean;
}) {
  const { group, multi, setMulti } = o;
  const intent = useMemo(() => parallelIntent(o.text), [o.text]);
  // Las variantes dependen de que haya un frame elegido: si cambia la selección se vuelve a preparar.
  const key = intent && !o.blocked ? `${intent.kind}:${intent.count}:${intent.axis}:${intent.kind === "variants" && !group.exploreProblem}` : null;
  const ask = o.ask || !intent?.certain;
  const fromIntent = useRef(group.fromIntent);
  fromIntent.current = group.fromIntent;
  const prepare = (how: "auto" | "accepted") => setMulti({ ...fromIntent.current(intent!), fromText: how });

  useEffect(() => {
    if (group.launching) return;
    if (!intent) dismissed = false;
    const mine = !!multi?.fromText;
    if (!key || o.thread) {
      if (mine) setMulti(null);
      return;
    }
    // «No quiero» delante de lo ya preparado: Intro no debe lanzarlo.
    if (multi?.fromText === "auto" && ask) setMulti(null);
    else if (mine) prepare(multi.fromText!);
    else if (!multi && !ask && !dismissed) prepare("auto");
    // Solo cuando cambia lo pedido: `multi` se lee, no dispara.
  }, [key, ask, o.thread, group.launching]);

  const label = intent && key ? `${intent.count} ${intent.kind === "split" ? "agentes · un solo diseño" : group.exploreProblem ? "versiones" : "variantes"}` : null;
  return {
    /** Etiqueta de lo ya preparado por el texto. */
    applied: multi?.fromText ? label : null,
    /** Lo que se puede hacer con un clic: moverlo a una conversación nueva (`move`) o prepararlo aquí. */
    offer: label && (o.thread || (!multi && ask)) ? { label: `Hacer con ${label}`, move: o.thread } : null,
    accept: () => prepare("accepted"),
    dismiss: () => {
      dismissed = true;
      setMulti(null);
    },
  };
}
