import { Fragment, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createLayerNameSelector } from "./layerNameSelector.ts";
import { parseMarkdown } from "./markdown.ts";
import { useEditor } from "../../state/store.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";
import { Markdown } from "./Messages.tsx";

export const ID_LEAD = /^([\w/-]+)(?: · ([\s\S]*))?$/;

/** Forma de un id generado por Jav (src/core/id.ts): 6 caracteres [a-z0-9], empieza por letra y, para no confundirlo con una palabra, con algún dígito. */
export const GENERATED_ID = /^(?=[a-z0-9]*\d)[a-z][a-z0-9]{5}$/;

/** Nombre de la capa `id` (o su tipo en español si no tiene nombre); null si no existe. Devuelve string: nunca objetos en el selector. */
export function useLayerName(id: string): string | null {
  return useEditor(useMemo(() => createLayerNameSelector(id), [id]));
}

/** ¿Hay que ocultar este id? Solo si no existe en el documento y tiene forma de id generado. Devuelve boolean estable. */
function useHiddenId(id: string): boolean {
  const name = useLayerName(GENERATED_ID.test(id) ? id : "");
  return GENERATED_ID.test(id) && name === null;
}

/** Lleva la capa a la vista: cambia de página si hace falta, la selecciona y encuadra. */
function revealLayer(id: string) {
  const s = useEditor.getState();
  const page = s.doc ? locateInEditor(s.doc, id)?.page.id : undefined;
  if (page && page !== s.pageId) s.setPage(page);
  s.setHover(null);
  s.setSelection([id]);
  s.requestFit([id]);
}

export function LayerChip({ id, name }: { id: string; name: string }) {
  const label = `Mostrar «${name}» en el lienzo`;
  const lit = useRef(false);
  const hover = (on: boolean) => {
    const s = useEditor.getState();
    lit.current = on;
    if (on) s.setHover(id);
    else if (s.hover === id) s.setHover(null);
  };
  // Si el chip desaparece con el puntero encima (streaming, cambio de hilo), no deja la caja colgada en el lienzo.
  useEffect(() => () => { if (lit.current && useEditor.getState().hover === id) useEditor.getState().setHover(null); }, [id]);
  return (
    <button
      type="button"
      data-tip={label}
      aria-label={label}
      onClick={() => revealLayer(id)}
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
      onFocus={() => hover(true)}
      onBlur={() => hover(false)}
      className="jav-layer-chip"
    >
      <span className="truncate">{name}</span>
    </button>
  );
}

/** «@Capa» de un mensaje enviado: chip con el nombre actual, o solo el texto si la capa ya no existe o es de otro documento. */
export function MentionChip({ id, name, docId }: { id: string; name: string; docId?: string }) {
  const now = useLayerName(id);
  const here = useEditor((s) => s.docId === docId);
  return now && here ? <LayerChip id={id} name={now} /> : <>@{name}</>;
}

/** Markdown mínimo: párrafos, listas (con viñeta o numeradas), encabezados, **negrita**, `código` y bloques ```. */
export function renderMarkdown(text: string): ReactNode {
  return parseMarkdown(text).map((block, i) => {
    switch (block.kind) {
      case "code":
        return (
          <pre key={i} className="my-1.5 overflow-x-auto rounded-lg bg-canvas p-2.5 font-mono text-fg">
            {block.text}
          </pre>
        );
      case "id":
        return <IdParagraph key={i} id={block.id} raw={block.raw} />;
      case "heading":
        return (
          <p key={i} className="mt-2.5 mb-1 font-semibold text-fg first:mt-0">
            {inline(block.text)}
          </p>
        );
      case "list": {
        const Tag = block.ordered ? "ol" : "ul";
        return (
          <Tag
            key={i}
            start={block.ordered && block.start !== 1 ? block.start : undefined}
            className={`my-1.5 ${block.ordered ? "list-decimal" : "list-disc"} space-y-1 pl-4 marker:text-muted`}
          >
            {block.items.map((item, k) => (
              <li key={k}>{inline(item)}</li>
            ))}
          </Tag>
        );
      }
      case "para":
        return (
          <p key={i} className="my-1.5 first:mt-0 last:mb-0">
            {block.lines.map((l, k) => (
              <Fragment key={k}>
                {k > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        );
    }
  });
}

function IdParagraph({ id, raw }: { id: string; raw: string }) {
  const hidden = useHiddenId(id);
  if (hidden) return null;
  return <p className="my-1.5 first:mt-0 last:mb-0">{raw.startsWith("`") ? inline(raw) : <CodeSpan text={id} bare />}</p>;
}

export function inline(text: string): ReactNode {
  // Partes impares: **negrita**, `código` (backticks balanceados) o un posible id suelto al final de la línea; pares: texto.
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\b[a-z0-9]{6}\b(?=\s*$))/g);
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i % 2 === 0) {
      if (part) out.push(part);
      continue;
    }
    if (part.startsWith("**") && part.endsWith("**")) out.push(<b key={i} className="font-semibold">{part.slice(2, -2)}</b>);
    else if (part.startsWith("`") && part.endsWith("`")) {
      const before = parts[i - 1] ?? "";
      const after = parts[i + 1] ?? "";
      // "Nombre (`id`)": el chip ya muestra el nombre, así que se decide al resolver (ParenCodeSpan).
      if (/\(\s*$/.test(before) && /^\s*\)/.test(after) && out.at(-1) === before && before) {
        out.length -= 1;
        out.push(<ParenCodeSpan key={i} text={part.slice(1, -1)} before={before} after={after} />);
        i++;
      } else out.push(<CodeSpan key={i} text={part.slice(1, -1)} />);
    } else out.push(<CodeSpan key={i} text={part} bare />);
  }
  return out;
}

/** "… Nombre (`id`) …": si el id es una capa llamada así, solo el chip (sin nombre repetido ni paréntesis). */
function ParenCodeSpan({ text, before, after }: { text: string; before: string; after: string }) {
  const name = useLayerName(text);
  const lead = before.replace(/\s*\(\s*$/, "");
  if (name && lead.endsWith(name)) {
    return (
      <>
        {lead.slice(0, lead.length - name.length)}
        <LayerChip id={text} name={name} />
        {after.replace(/^\s*\)/, "")}
      </>
    );
  }
  return (
    <>
      {before}
      <CodeSpan text={text} />
      {after}
    </>
  );
}

/** `código` en mensajes: si es un id del documento, se vuelve un chip con el nombre de la capa. */
function CodeSpan({ text, bare = false }: { text: string; bare?: boolean }) {
  const name = useLayerName(text);
  if (!name) return bare ? text : <code className="rounded bg-canvas px-1 py-px font-mono">{text}</code>;
  return <LayerChip id={text} name={name} />;
}
