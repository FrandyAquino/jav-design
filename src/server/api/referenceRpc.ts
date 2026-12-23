import { ReferenceInput, referenceScene } from "../../core/library/references/read.ts";
import { REFERENCE_RENDER_TIMEOUT, renderReferenceFrame } from "../export/referenceRenderer.ts";

type ReferenceImage = Awaited<ReturnType<typeof renderReferenceFrame>>;
export type ReferenceResult = ReturnType<typeof referenceScene>["metadata"] & ReferenceImage & {
  renderer: "html-chrome";
  verification: "canonical-reference-only";
};

/** Sin DocStore ni puente al editor. El único estado es la caché de las ocho referencias por modo. */
export function createReferenceRpc(render = renderReferenceFrame) {
  const images = new Map<string, ReferenceImage>();
  let pending: { key: string; image: Promise<ReferenceImage> } | undefined;

  return async function getReference({ agent: _agent, chat: _chat, ...params }: Record<string, unknown>): Promise<ReferenceResult> {
    const input = ReferenceInput.safeParse(params);
    if (!input.success) throw new Error("Indica un id de la guía «referencias» y, opcionalmente, modo claro u oscuro.");
    const { doc, metadata } = referenceScene(input.data);
    if (Buffer.byteLength(JSON.stringify(metadata)) > 64 * 1024)
      throw new Error("La estructura de la referencia supera el límite de bytes.");

    const key = `${metadata.id}:${metadata.mode}`;
    let image = images.get(key);
    if (!image) {
      if (pending && pending.key !== key) throw new Error("Hay una referencia renderizándose. Vuelve a intentarlo cuando termine.");
      if (!pending) {
        const signal = AbortSignal.timeout(REFERENCE_RENDER_TIMEOUT);
        const image = render(doc, metadata.id, signal).then(value => {
          signal.throwIfAborted();
          images.set(key, value);
          return value;
        }).finally(() => { pending = undefined; });
        pending = { key, image };
      }
      image = await pending.image;
    }
    return { ...metadata, ...image, limitations: [...image.limitations], renderer: "html-chrome", verification: "canonical-reference-only" };
  };
}
