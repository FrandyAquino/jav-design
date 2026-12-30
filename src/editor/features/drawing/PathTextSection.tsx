import { useEffect, useRef, type FocusEvent, type RefObject, type SyntheticEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { JavNode } from "../../../core/model/types.ts";
import { sendConfirmedOps, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, Grid, NumberInput, Section, TextArea } from "../../ui/fields.tsx";
import { IconButton } from "../inspector/InspectorControls.tsx";
import { FontPicker } from "../inspector/FontPicker.tsx";
import { PATH_TEXT_START, afterEcho, editedMeanwhile, pathTextKey, pathTextPatch, type PathText } from "./pathTextModel.ts";

const INTENT = "Texto en trayecto";

/** Texto que sigue un trazado. Cada campo se guarda al confirmarlo, como el resto del inspector. */
export default function PathTextSection({ node }: { node: JavNode }) {
  const docId = useEditor((s) => s.docId), page = useEditor((s) => s.pageId);
  const value = node.pathText;
  /** Lo último enviado y aún sin eco: dos cambios seguidos parten uno del otro y no del valor anterior. */
  const sent = useRef<(PathText | null)[]>([]);
  /** Lo que se veía al entrar en el campo: sobre eso decide la persona. */
  const started = useRef<PathText | null>(null);
  /** Lo que se veía al pulsar el botón de un desplegable: aparte, porque el campo que se deja aún tiene que guardar lo suyo. */
  const opened = useRef<PathText | null>(null);
  /** Último control enfocado de la sección y si el foco pasó a un desplegable suyo (se pinta fuera, en un portal). */
  const focus = useRef<{ control: EventTarget | null; away: boolean }>({ control: null, away: false });
  const stored = pathTextKey(value);
  useEffect(() => { sent.current = afterEcho(sent.current, stored); }, [stored]);
  const latest = () => (sent.current.length ? sent.current.at(-1)! : value ?? null);

  const save = async (next: PathText | null, seen: RefObject<PathText | null> = started) => {
    // Lo que se veía al editar: si otra persona lo cambió entretanto, el servidor rechaza el lote.
    const expectedPathText = JSON.stringify(latest());
    sent.current = [...sent.current, next];
    started.current = opened.current = next;
    try {
      await sendConfirmedOps({ docId, page, intent: INTENT, ops: [{ op: "update", id: node.id, props: { pathText: next }, expectedPathText }] });
    } catch (error) {
      sent.current = [];
      // Solo la de este control: la del otro sigue valiendo para detectar cambios ajenos.
      seen.current = null;
      showError(error instanceof Error ? error.message : String(error));
    }
  };
  const set = (patch: Partial<PathText>, seen: RefObject<PathText | null> = started) => {
    const base = latest();
    if (base && editedMeanwhile(seen.current, base, patch)) {
      seen.current = null;
      return showError("Otra persona cambió este campo mientras lo editabas. Lo tuyo sigue escrito: confírmalo otra vez para guardarlo o pulsa Esc para ver lo suyo.");
    }
    const next = base && pathTextPatch(base, patch);
    if (next) void save(next, seen);
  };

  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const inside = e.currentTarget.contains(e.target), was = focus.current;
    focus.current = { control: inside ? e.target : was.control, away: !inside };
    // Dentro del desplegable, y al volver de él, se sigue decidiendo sobre lo que se veía al abrirlo.
    if (!inside || (was.away && e.target === was.control)) return;
    started.current = latest();
  };
  /** Pulsar el botón que abre un desplegable: lo que se ve ahora es la referencia, también si ya tenía el foco. */
  const onPress = (e: SyntheticEvent<HTMLElement>) => {
    if (e.target instanceof Element && e.currentTarget.contains(e.target) && e.target.closest("button")) opened.current = latest();
  };

  if (!value) {
    return (
      <Section title="Texto en trayecto" action={
        <IconButton title="Añadir texto en trayecto" onClick={() => void save(PATH_TEXT_START)}>
          <Plus size={12} aria-hidden />
        </IconButton>
      } />
    );
  }
  return (
    <Section title="Texto en trayecto" action={
      <IconButton title="Quitar texto en trayecto" onClick={() => void save(null)}>
        <Trash2 size={12} aria-hidden />
      </IconButton>
    }>
      <div className="contents" onFocusCapture={onFocus} onPointerDownCapture={onPress} onKeyDownCapture={onPress}>
      <TextArea ariaLabel="Contenido del trayecto" value={value.text} onCommit={(text) => set({ text })} />
      <FontPicker value={value.font} weight={400} onChange={(font) => set({ font }, opened)} />
      <Grid>
        <NumberInput label="T" title="Tamaño de la letra" value={value.size} min={1} max={1000} onCommit={(size) => (typeof size === "number" && size > 0 && size <= 1000 ? set({ size }) : false)} />
        <NumberInput label="Inicio" title="Dónde empieza el texto sobre el trazado, en px" value={value.offset} min={0} max={100000} onCommit={(offset) => (typeof offset === "number" && offset >= 0 && offset <= 100000 ? set({ offset }) : false)} />
      </Grid>
      <ColorInput value={value.color} allowEmpty={false} onCommit={(color) => color && set({ color }, focus.current.away ? opened : started)} />
      </div>
    </Section>
  );
}
