import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { applyBlocker, cancelCrop, cropProblem, enterCrop, planCrop } from "../../../src/editor/state/cropActions.ts";
import { answerCropSend, getCropSend, resetCropSendForTests, settleCropBeforeSend } from "../../../src/editor/state/cropSendConfirm.ts";
import { useEditor, type CropState } from "../../../src/editor/state/store.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** DOM e `Image` simulados para entrar en el modo recorte; las cargas se resuelven a mano. */
function mockCropDom(t: TestContext) {
  const images: DeferredImage[] = [];
  class DeferredImage {
    naturalWidth = 320;
    naturalHeight = 180;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    src = "";
    constructor() { images.push(this); }
  }
  const world = {
    hasAttribute: () => false,
    closest: () => world,
    querySelector: () => el,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
  };
  const el = {
    offsetWidth: 320, offsetHeight: 180, parentElement: world,
    hasAttribute: () => true,
    closest: () => el,
    getBoundingClientRect: () => ({ left: 40, top: 60, width: 320, height: 180 }),
  };
  for (const [key, value] of Object.entries({ Image: DeferredImage, document: { querySelector: () => world }, CSS: { escape: (s: string) => s }, getComputedStyle: () => ({ transform: "none" }) })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return images;
}

test("una carga de imagen de un recorte cancelado no modifica el siguiente sobre la misma capa", (t) => {
  const previous = useEditor.getState();
  const images = mockCropDom(t);
  t.after(() => useEditor.setState(previous));
  const doc = seed();
  useEditor.setState({ doc, docId: "test", pageId: doc.pages[0].id, selection: ["img"], crop: null, camera: { x: 0, y: 0, zoom: 1 } });
  assert.equal(enterCrop("img"), true);
  cancelCrop();
  assert.equal(enterCrop("img"), true);
  images[0].onload?.();
  assert.equal(useEditor.getState().crop?.status, "loading");
  images[1].onload?.();
  assert.equal(useEditor.getState().crop?.status, "ready");
  images[0].onerror?.();
  assert.equal(useEditor.getState().crop?.status, "ready");
});

test("enviar al chat con el modo recorte abierto y sin cambios lo cierra y vuelve a mostrar la imagen para la captura", async (t) => {
  const previous = useEditor.getState();
  const images = mockCropDom(t);
  t.after(() => useEditor.setState(previous));
  const doc = seed();
  useEditor.setState({ doc, docId: "test", pageId: doc.pages[0].id, selection: ["img"], crop: null, patches: {}, connected: true, camera: { x: 0, y: 0, zoom: 1 } });
  assert.equal(enterCrop("img"), true);
  images[0]!.onload?.();
  // En el modo recorte la capa real está escondida: eso es lo que dejaba la captura en un rectángulo vacío.
  assert.deepEqual(useEditor.getState().patches, { img: { opacity: 0 } });
  assert.deepEqual(await settleCropBeforeSend(), { ok: true });
  assert.equal(useEditor.getState().crop, null);
  assert.deepEqual(useEditor.getState().patches, {});
  assert.equal(getCropSend().open, false);
});

test("un recorte modificado nunca se aplica al enviar sin preguntar: cancelar no envía y lo deja abierto; descartar lo quita", async (t) => {
  const previous = useEditor.getState();
  const images = mockCropDom(t);
  t.after(() => { resetCropSendForTests(); useEditor.setState(previous); });
  const doc = seed();
  useEditor.setState({ doc, docId: "test", pageId: doc.pages[0].id, selection: ["img"], crop: null, patches: {}, connected: true, camera: { x: 0, y: 0, zoom: 1 } });
  assert.equal(enterCrop("img"), true);
  images[0]!.onload?.();
  const c = useEditor.getState().crop!;
  useEditor.setState({ crop: { ...c, window: { ...c.window, w: c.window.w / 2 } } });

  const cancelled = settleCropBeforeSend();
  assert.equal(getCropSend().open, true);
  answerCropSend("cancel");
  assert.deepEqual(await cancelled, { ok: false, reason: null });
  assert.notEqual(useEditor.getState().crop, null);
  assert.equal(useEditor.getState().doc, doc);

  const discarded = settleCropBeforeSend();
  answerCropSend("discard");
  assert.deepEqual(await discarded, { ok: true });
  assert.equal(useEditor.getState().crop, null);
  assert.equal(useEditor.getState().doc, doc);
});

function seed(): JavDocument {
  const ops: Op[] = [
    {
      op: "insert",
      parent: null,
      node: {
        id: "f",
        type: "frame",
        width: 600,
        height: 600,
        children: [
          { id: "img", type: "image", x: 40, y: 60, width: 320, height: 180, src: PNG },
          { id: "empty", type: "image", x: 0, y: 0, width: 100, height: 100 },
          { id: "lock", type: "image", x: 0, y: 0, width: 100, height: 100, src: PNG, locked: true },
          { id: "box", type: "rect", x: 0, y: 0, width: 10, height: 10 },
        ],
      },
    },
  ];
  return applyOps(blankDocument("Prueba"), ops).doc;
}

test("cropProblem: los motivos de la spec y null cuando se puede", () => {
  const doc = seed();
  assert.equal(cropProblem(doc, "img"), null);
  assert.equal(cropProblem(doc, "empty"), "Añade una imagen primero");
  assert.equal(cropProblem(doc, "lock"), "La capa está bloqueada");
  assert.equal(cropProblem(doc, "inst/img"), "Recorta la imagen en su componente");
  assert.equal(cropProblem(doc, "box"), "Solo se pueden recortar imágenes");
  assert.equal(cropProblem(doc, "nope"), "Solo se pueden recortar imágenes");
});

type Plan = Pick<CropState, "image" | "window" | "box" | "m" | "free">;
const base = (over: Partial<Plan> = {}): Plan => ({
  box: { x: 40, y: 60, w: 320, h: 180 },
  m: [1, 0, 0, 1],
  free: true,
  image: { x: 0, y: 0, w: 320, h: 180 },
  window: { x: 0, y: 0, w: 320, h: 180 },
  ...over,
});

test("planCrop: la ventana pasa a ser la caja (x, y, width, height) y se escribe crop", () => {
  const p = planCrop(base({ image: { x: -20, y: -10, w: 400, h: 225 }, window: { x: 30, y: 20, w: 200, h: 100 } })).props as Record<string, unknown>;
  assert.deepEqual(p.crop, { x: 0.125, y: 0.1333, w: 0.5, h: 0.4444 });
  assert.equal(p.x, 70);
  assert.equal(p.y, 80);
  assert.equal(p.width, 200);
  assert.equal(p.height, 100);
});

test("planCrop: solo escribe los ejes de la caja que cambian", () => {
  const p = planCrop(base({ image: { x: 0, y: 0, w: 640, h: 180 }, window: { x: 0, y: 0, w: 320, h: 180 } })).props as Record<string, unknown>;
  assert.deepEqual(Object.keys(p), ["crop"]);
  const onlyW = planCrop(base({ image: { x: 0, y: 0, w: 320, h: 180 }, window: { x: 0, y: 0, w: 200, h: 180 } })).props as Record<string, unknown>;
  assert.deepEqual(Object.keys(onlyW).sort(), ["crop", "width"]);
});

test("planCrop en auto layout: sin x ni y (la posición la da el flujo)", () => {
  const p = planCrop(base({ free: false, image: { x: -20, y: -10, w: 400, h: 225 }, window: { x: 30, y: 20, w: 200, h: 100 } })).props as Record<string, unknown>;
  assert.equal("x" in p, false);
  assert.equal("y" in p, false);
  assert.equal(p.width, 200);
  assert.equal(p.height, 100);
});

test("planCrop con la capa girada 90°: el centro se desplaza por la matriz y nada salta", () => {
  // Capa 100 × 50 en (0,0) girada 90° horario: m = [0, 1, -1, 0]. La ventana es la mitad izquierda (x local 0…50).
  const p = planCrop({
    box: { x: 0, y: 0, w: 100, h: 50 },
    m: [0, 1, -1, 0],
    free: true,
    image: { x: 0, y: 0, w: 100, h: 50 },
    window: { x: 0, y: 0, w: 50, h: 50 },
  }).props as Record<string, unknown>;
  // Centro viejo (50, 25); el de la ventana está a (−25, 0) del centro en local → (0, −25) en pantalla girada.
  // Centro nuevo (50, 0): x = 50 − 25, y = 0 − 25.
  assert.equal(p.x, 25);
  assert.equal(p.y, -25);
  assert.equal(p.width, 50);
  assert.equal(p.height, undefined);
});

test("planCrop: el crop respeta el esquema (x + w ≤ 1, mínimo MIN_CROP)", () => {
  const p = planCrop(base({ image: { x: 0, y: 0, w: 1000, h: 1000 }, window: { x: 996, y: 996, w: 4, h: 4 } })).props as { crop: { x: number; y: number; w: number; h: number } };
  assert.ok(p.crop.w >= 0.01 && p.crop.h >= 0.01);
  assert.ok(p.crop.x + p.crop.w <= 1 && p.crop.y + p.crop.h <= 1);
});

test("el lote de planCrop lo acepta applyOps y deja crop en la imagen", () => {
  const doc = seed();
  const { props } = planCrop(base({ image: { x: -20, y: -10, w: 400, h: 225 }, window: { x: 30, y: 20, w: 200, h: 100 } }));
  const out = applyOps(doc, [{ op: "update", id: "img", props } as Op]).doc;
  const node = out.pages[0]!.children[0]!.children!.find((n) => n.id === "img")!;
  assert.deepEqual(node.crop, { x: 0.125, y: 0.1333, w: 0.5, h: 0.4444 });
  assert.equal(node.width, 200);
  assert.equal(node.x, 70);
});

test("applyBlocker: cargando, error y sin conexión, por ese orden", () => {
  const c = { status: "loading" } as CropState;
  assert.equal(applyBlocker(c, true), "Cargando la imagen…");
  assert.equal(applyBlocker({ ...c, status: "error" }, false), "No se pudo cargar la imagen para recortarla");
  assert.equal(applyBlocker({ ...c, status: "ready" }, false), "Sin conexión: espera a que vuelva para aplicar");
  assert.equal(applyBlocker({ ...c, status: "ready" }, true), null);
});
