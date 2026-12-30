import { useEffect, useRef, useState } from "react";
import { keyboardCommand, type CommandId } from "../../core/keyboard/commands.ts";
import type { KeyPlatform } from "../../core/keyboard/types.ts";
import { hasForegroundLayer, isTypingTarget, keyPlatform } from "../lib/keyboardScope.ts";
import { hotkeyDeclaration, matchesCommand, type CommandAction } from "./appHotkeys.ts";
import { useEditor } from "./store.ts";

/**
 * Teclas de los modos del lienzo (fase 3): avisos de confirmación, arrastres en curso, Recortar, Editar trazado y
 * Pluma, más las teclas MANTENIDAS (Espacio, ⌥) y la liberación de los gestos de teclado (empujón del trazado).
 *
 * Por qué no van por `useHotkeys` de TanStack, como el editor:
 * - El orden. TanStack escucha en el documento; los menús, el tooltip y las capas de la interfaz escuchan en la
 *   ventana en captura, antes. Si los modos bajaran al documento, el Escape del menú contextual y el de un modo
 *   llegarían en otro orden. Aquí hay UN oyente en la ventana (captura) con una precedencia fija
 *   (`MODE_PRECEDENCE`), que no depende de quién se montó antes (hasta la fase 2 lo decidía el orden de
 *   `addEventListener`: un aviso abierto antes que el menú le robaba el Escape).
 * - Las teclas mantenidas y los gestos que se confirman al soltar no son «un comando por pulsación».
 * Las teclas salen igualmente del registro: el emparejado es el de TanStack (`matchesCommand`), con modificadores
 * exactos, la protección al escribir y la política de repetición del registro. No hay otro clasificador.
 *
 * Repeticiones (tecla mantenida al entrar o salir de un modo): cada tecla recuerda qué REGISTRO (la sesión del modo
 * montada, no solo su ámbito) y qué documento usaron su pulsación inicial hasta soltarla. Una repetición solo
 * ejecuta el comando si es de repetición libre y la misma sesión, en el mismo documento, usó la pulsación; si el modo
 * la reconoce pero la pulsación empezó en otro sitio (otra sesión, otro documento, el editor, o es de una vez), se
 * consume sin ejecutar nada; y la repetición de una pulsación que usó un modo ya cerrado tampoco baja al editor.
 * Toda pulsación nueva (no repetición) borra lo anterior de su tecla, y soltar ⌘/Ctrl lo borra todo: macOS no envía
 * el keyup de una tecla soltada con ⌘ pulsado, y un dueño perdido no puede quedarse las repeticiones de otra pulsación.
 */

/** Ámbitos del registro que escuchan aquí, de más prioritario a menos. */
export type ModeScope = "toast" | "gesture" | "crop" | "pathEdit" | "pen";
/**
 * Precedencia del Escape y del resto de teclas compartidas. Por encima de todos, las capas de interfaz visibles
 * (menú, diálogo: `hasForegroundLayer`), que se quedan sus teclas; por debajo, el editor (`app/EditorHotkeys.tsx`).
 * Recorte, trazado y pluma no coinciden nunca (cada uno sale del otro), pero el orden queda fijado igualmente.
 */
export const MODE_PRECEDENCE: readonly ModeScope[] = ["toast", "gesture", "crop", "pathEdit", "pen"];

export interface ModeLayer {
  readonly scope: ModeScope;
  /** Acciones por comando. `false` = no la ha usado: la tecla sigue al siguiente ámbito y al editor. */
  readonly actions: () => Partial<Record<CommandId, CommandAction>>;
  /** Estado del que depende que el comando compita por la tecla (sin evento, sin efectos). */
  readonly enabled?: (id: CommandId) => boolean;
  /** Guarda que mira el evento: `true` = la tecla no es de este ámbito (controles, menús…). */
  readonly guard?: (e: KeyboardEvent, id: CommandId) => boolean;
  /** Consumir también ante los demás oyentes de la ventana (el aviso, como antes de la fase 3). */
  readonly immediate?: boolean;
}

/** Quién usó la pulsación inicial de una tecla: el registro concreto (o `widget`, un control local) y el documento. */
export interface PressOwner {
  readonly by: ModeLayer | "widget";
  readonly doc: string | null;
}
/** Dueño de la pulsación vigente de cada tecla, hasta soltarla o pulsarla de nuevo. */
export type PressOwners = Map<string, PressOwner>;

const ownerScope = (o: PressOwner): ModeScope | "widget" => (o.by === "widget" ? "widget" : o.by.scope);

const keyId = (e: Pick<KeyboardEvent, "code" | "key">): string => e.code || e.key;

/** Destino real de la tecla (dentro de un shadow DOM, `event.target` es el anfitrión), como `commandCallback`. */
export const keyTarget = (e: KeyboardEvent): EventTarget | null => e.composedPath?.()[0] ?? e.target;

function consume(e: KeyboardEvent, immediate: boolean | undefined) {
  e.preventDefault();
  if (immediate) e.stopImmediatePropagation();
  else e.stopPropagation();
}

function ordered(layers: readonly ModeLayer[]): ModeLayer[] {
  return [...layers].sort((a, b) => MODE_PRECEDENCE.indexOf(a.scope) - MODE_PRECEDENCE.indexOf(b.scope));
}

/** Primer comando (por precedencia) que reconoce el evento y puede competir por él. */
function* candidates(layers: readonly ModeLayer[], e: KeyboardEvent, platform: KeyPlatform) {
  for (const layer of ordered(layers)) {
    const actions = layer.actions();
    for (const id of Object.keys(actions) as CommandId[]) {
      if (!matchesCommand(id, e, platform)) continue;
      if (layer.enabled && !layer.enabled(id)) continue;
      if (keyboardCommand(id).typing === "block" && isTypingTarget(keyTarget(e))) continue;
      if (layer.guard?.(e, id)) continue;
      yield { layer, id, action: actions[id]! };
    }
  }
}

export interface ModeDispatch {
  readonly scope: ModeScope | "widget";
  /** Comando ejecutado, o `null` si se consumió sin ejecutar (repetición que no le toca). */
  readonly id: CommandId | null;
}

/**
 * Reparte una pulsación entre los modos montados. Puro salvo por el evento y las acciones (se prueba sin DOM).
 * Devuelve quién la consumió, o `null` si no es de ningún modo (sigue su camino sin tocar).
 */
export function dispatchModeKey(
  layers: readonly ModeLayer[],
  e: KeyboardEvent,
  platform: KeyPlatform,
  owners: PressOwners,
  doc: string | null = null,
): ModeDispatch | null {
  const k = keyId(e);
  if (e.repeat) {
    const owner = owners.get(k);
    const hit = candidates(layers, e, platform).next().value;
    if (!hit) {
      if (owner === undefined) return null;
      // La pulsación la usó un modo (o un control) que ya no la quiere: su repetición no baja al editor.
      consume(e, false);
      return { scope: ownerScope(owner), id: null };
    }
    const same = owner?.by === hit.layer && owner.doc === doc;
    if (same && keyboardCommand(hit.id).repeat === "allow" && hit.action(e) !== false) {
      consume(e, hit.layer.immediate);
      return { scope: hit.layer.scope, id: hit.id };
    }
    consume(e, hit.layer.immediate);
    return { scope: owner ? ownerScope(owner) : hit.layer.scope, id: null };
  }
  // Pulsación nueva: lo que quedara de una anterior (keyup perdido) ya no cuenta.
  owners.delete(k);
  for (const hit of candidates(layers, e, platform)) {
    if (hit.action(e) === false) continue;
    consume(e, hit.layer.immediate);
    owners.set(k, { by: hit.layer, doc });
    return { scope: hit.layer.scope, id: hit.id };
  }
  return null;
}

// ── Oyente único ────────────────────────────────────────────────────────────────────────────────────────

const platform = keyPlatform();
const layers: ModeLayer[] = [];
const owners: PressOwners = new Map();
let installed = false;
const currentDoc = (): string | null => useEditor.getState().docId || null;

function onKeyDown(e: KeyboardEvent) {
  // Antes de cualquier salida: una pulsación nueva nunca hereda el dueño de otra (aunque la use un menú o un campo).
  if (!e.repeat) owners.delete(keyId(e));
  // Un componente que ya usó la tecla no la comparte; las capas de interfaz visibles se quedan sus teclas.
  if (e.defaultPrevented || hasForegroundLayer()) return;
  dispatchModeKey(layers, e, platform, owners, currentDoc());
}
function onKeyUp(e: KeyboardEvent) {
  // Soltar ⌘/Ctrl concilia los keyup que macOS no envía mientras están pulsadas.
  if (e.key === "Meta" || e.key === "Control") owners.clear();
  else owners.delete(keyId(e));
}
const clearOwners = () => owners.clear();
const onHidden = () => document.hidden && owners.clear();

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Se queda instalado: la repetición de una pulsación de un modo ya cerrado también debe consumirse.
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", clearOwners);
  document.addEventListener("visibilitychange", onHidden);
}

// Recarga en caliente (desarrollo): el módulo nuevo instala su propio oyente; el viejo se retira.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (!installed) return;
    installed = false;
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", clearOwners);
    document.removeEventListener("visibilitychange", onHidden);
  });
}

/** Registra un ámbito. Dentro del mismo ámbito gana el último montado. Devuelve la baja. */
export function registerModeLayer(layer: ModeLayer): () => void {
  install();
  layers.unshift(layer);
  return () => {
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
  };
}

/**
 * Un control local (menú contextual, campo de nombre) que usó la tecla y se cierra con ella: sus repeticiones no
 * deben llegar a lo que quede debajo (el Escape mantenido sobre un menú no sube luego al contenedor).
 */
export function claimPress(e: KeyboardEvent): void {
  install();
  if (!e.repeat) owners.set(keyId(e), { by: "widget", doc: currentDoc() });
}

/** Registra las acciones de un ámbito; siempre lee las del último render (sin volver a registrar). */
export function useModeHotkeys(
  scope: ModeScope,
  actions: Partial<Record<CommandId, CommandAction>>,
  options: Omit<ModeLayer, "scope" | "actions"> = {},
): void {
  const latest = useRef({ actions, options });
  latest.current = { actions, options };
  const immediate = options.immediate;
  useEffect(
    () =>
      registerModeLayer({
        scope,
        immediate,
        actions: () => latest.current.actions,
        enabled: (id) => latest.current.options.enabled?.(id) ?? true,
        guard: (e, id) => latest.current.options.guard?.(e, id) ?? false,
      }),
    [scope, immediate],
  );
}

// ── Teclas mantenidas y liberación ──────────────────────────────────────────────────────────────────────

/** ¿Es la misma tecla que la del comando, con cualquier modificador? (Soltar no mira modificadores.) */
export function isCommandKey(id: CommandId, e: Pick<KeyboardEvent, "key" | "code">, p: KeyPlatform = platform): boolean {
  return hotkeyDeclaration(id, p).chords.some((c) =>
    "code" in c && c.code !== undefined ? e.code === c.code : (c.key === "Space" ? e.key === " " : e.key.toLowerCase() === String(c.key).toLowerCase()),
  );
}

/** Motivos por los que se suelta una tecla mantenida aunque no llegue su keyup. */
export type ReleaseCause = "keyup" | "blur" | "hidden" | "document" | "unmount";

export interface KeyHold {
  keydown(e: KeyboardEvent): void;
  keyup(e: KeyboardEvent): void;
  release(cause: ReleaseCause): void;
  readonly held: boolean;
}

/**
 * Cierre de una tecla mantenida, puro. La acepta el keydown que cumple `accept`; la suelta el keyup de la MISMA
 * tecla (con cualquier modificador y aunque ya no sea elegible), o el de ⌘/Ctrl (macOS no envía el keyup de una
 * tecla soltada con ⌘ pulsado), o `release` (foco, pestaña, documento, desmontar). Las repeticiones mientras se
 * mantiene se anulan si `preventDefault` (Espacio no desplaza la página).
 */
export function createKeyHold(opts: {
  isKey: (e: KeyboardEvent) => boolean;
  accept: (e: KeyboardEvent) => boolean;
  onChange: (held: boolean, cause?: ReleaseCause) => void;
  preventDefault?: boolean;
  /** Soltar también con el keyup de ⌘/Ctrl (por defecto sí; no para un modificador como ⌥). */
  releaseOnSystemKey?: boolean;
}): KeyHold {
  let held = false;
  const release = (cause: ReleaseCause) => {
    if (!held) return;
    held = false;
    opts.onChange(false, cause);
  };
  return {
    get held() {
      return held;
    },
    keydown(e) {
      if (held) {
        if (opts.preventDefault && opts.isKey(e)) e.preventDefault();
        return;
      }
      if (e.repeat || !opts.accept(e)) return;
      held = true;
      if (opts.preventDefault) e.preventDefault();
      opts.onChange(true);
    },
    keyup(e) {
      if (opts.isKey(e) || (opts.releaseOnSystemKey !== false && (e.key === "Meta" || e.key === "Control"))) release("keyup");
    },
    release,
  };
}

/**
 * Suelta lo que haga falta al perder la ventana el foco, ocultarse la pestaña, cambiar de documento o desmontar.
 * Escucha en captura en la ventana: el `stopPropagation` de Inicio o de un campo no puede quedarse el keyup.
 */
export function useKeyRelease(onKeyUp: ((e: KeyboardEvent) => void) | null, release: (cause: ReleaseCause) => void): void {
  const latest = useRef({ onKeyUp, release });
  latest.current = { onKeyUp, release };
  useEffect(() => {
    const up = (e: KeyboardEvent) => latest.current.onKeyUp?.(e);
    const blur = () => latest.current.release("blur");
    const hidden = () => document.hidden && latest.current.release("hidden");
    const unsubscribe = useEditor.subscribe((s, prev) => s.docId !== prev.docId && latest.current.release("document"));
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      unsubscribe();
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
      latest.current.release("unmount");
    };
  }, []);
}

/**
 * Tecla mantenida como estado de React (Espacio = mano temporal, ⌥ = medidas). `key` es el comando del registro
 * (Espacio) o un predicado para un modificador (⌥ no es un comando: es el estado de un modificador que leen los
 * gestos). `onChange` recibe además el motivo al soltar.
 */
export function useKeyHold(opts: {
  key: CommandId | ((e: KeyboardEvent) => boolean);
  accept: (e: KeyboardEvent) => boolean;
  onChange?: (held: boolean, e?: KeyboardEvent) => void;
  preventDefault?: boolean;
  releaseOnSystemKey?: boolean;
}): boolean {
  const [held, setHeld] = useState(false);
  const latest = useRef(opts);
  latest.current = opts;
  const hold = useRef<KeyHold | null>(null);
  const last = useRef<KeyboardEvent | undefined>(undefined);
  hold.current ??= createKeyHold({
    isKey: (e) => {
      const k = latest.current.key;
      return typeof k === "function" ? k(e) : isCommandKey(k, e);
    },
    accept: (e) => {
      const k = latest.current.key;
      return (typeof k === "function" ? k(e) : matchesCommand(k, e, platform)) && latest.current.accept(e);
    },
    onChange: (next) => {
      setHeld(next);
      latest.current.onChange?.(next, last.current);
    },
    preventDefault: opts.preventDefault,
    releaseOnSystemKey: opts.releaseOnSystemKey,
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      last.current = e;
      hold.current!.keydown(e);
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, []);
  useKeyRelease(
    (e) => {
      last.current = e;
      hold.current!.keyup(e);
    },
    (cause) => {
      last.current = undefined;
      hold.current!.release(cause);
    },
  );
  return held;
}
