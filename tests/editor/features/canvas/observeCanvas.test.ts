import assert from "node:assert/strict";
import { test } from "node:test";
import { observeCanvas } from "../../../../src/editor/features/canvas/observeCanvas.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";

test('reemplazar el mundo vacío vuelve a observar raíces tardías y limpia el mundo anterior', (t) => {
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  let mutate!: (records: { type: string; target: object }[]) => void;
  const observed = new Set<object>(), resized = new Set<object>();
  const original = new Map<string, PropertyDescriptor | undefined>();
  let dispose = () => {};
  const replace = (name: string, value: unknown) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  replace('document', { fonts: new EventTarget() });
  replace('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
  replace('cancelAnimationFrame', (id: number) => frames.delete(id));
  replace('ResizeObserver', class { observe(target: object) { resized.add(target); } disconnect() { resized.clear(); } });
  replace('MutationObserver', class {
    constructor(cb: typeof mutate) { mutate = records => cb(records.filter(r => observed.has(r.target))); }
    observe(target: object) { observed.add(target); }
    disconnect() { observed.clear(); }
  });
  t.after(() => { dispose(); for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  } });
  const oldWorld = Object.assign(new EventTarget(), { children: [] as object[] });
  let world: typeof oldWorld | null = oldWorld;
  const viewport = Object.assign(new EventTarget(), { querySelector: () => world }) as unknown as HTMLElement;
  const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(cb => cb(0)); };
  let calls = 0;
  dispose = observeCanvas(viewport, () => { calls++; });
  frame();
  const root = {};
  world = Object.assign(new EventTarget(), { children: [root] });
  // El reemplazo ocurre después de cualquier notificación del store: solo childList puede detectarlo.
  if (observed.has(viewport)) mutate([{ type: 'childList', target: viewport }]);
  assert.equal(frames.size, 1, 'reemplazar una página vacía debe programar la medida');
  frame();
  assert.equal(calls, 2);
  assert.ok(observed.has(world) && observed.has(viewport));
  assert.ok(!observed.has(oldWorld) && resized.has(root));
  oldWorld.dispatchEvent(new Event('scroll'));
  assert.equal(frames.size, 0, 'scroll del mundo desmontado no vuelve a medir');
  world.dispatchEvent(new Event('scroll')); frame();
  assert.equal(calls, 3);
  const lazyRoot = {};
  world.children.push(lazyRoot);
  mutate([{ type: 'childList', target: world }]); frame();
  assert.ok(resized.has(lazyRoot), 'una raíz diferida queda observada');
  const previous = world;
  world = null;
  mutate([{ type: 'childList', target: viewport }]); frame();
  assert.ok(observed.has(viewport) && !observed.has(previous));
  assert.deepEqual([...resized], [viewport]);
  dispose();
  assert.equal(observed.size, 0);
  assert.equal(resized.size, 0);
});

test("geometry observation is idle, coalesced, deadline-driven and disposable", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  let resize!: () => void;
  let mutate!: (records: unknown[]) => void;
  let disconnected = 0;
  const fonts = new EventTarget();
  const original = new Map<string, PropertyDescriptor | undefined>();
  const replace = (name: string, value: unknown) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  replace("document", { fonts });
  replace("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
  replace("cancelAnimationFrame", (id: number) => frames.delete(id));
  replace("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() { disconnected++; } });
  replace("MutationObserver", class { constructor(cb: (records: unknown[]) => void) { mutate = cb; } observe() {} disconnect() { disconnected++; } });
  t.after(() => { for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  } });
  const world = Object.assign(new EventTarget(), { children: [] });
  const viewport = Object.assign(new EventTarget(), { querySelector: () => world }) as unknown as HTMLElement;
  const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach((cb) => cb(0)); };
  let calls = 0;
  let deadline: number | undefined;
  const dispose = observeCanvas(viewport, () => { calls++; return deadline; });
  frame();
  assert.equal(calls, 1);
  assert.equal(frames.size, 0);
  t.mock.timers.tick(2000);
  assert.equal(frames.size, 0, "no idle polling");
  useEditor.setState({ error: "unrelated chat/notification change" });
  assert.equal(frames.size, 0);
  dispose.invalidate();
  dispose.invalidate();
  assert.equal(frames.size, 1, "cambiar destinos sin tocar el mundo programa un único cuadro");
  useEditor.getState().setCamera({ x: 2, y: 3, zoom: 1 });
  resize();
  mutate([]);
  fonts.dispatchEvent(new Event("loadingdone"));
  assert.equal(frames.size, 1, "invalidations are coalesced");
  deadline = Date.now() + 100;
  frame();
  assert.equal(calls, 2);
  t.mock.timers.tick(100);
  assert.equal(frames.size, 1, "highlight expiration invalidates geometry");
  deadline = undefined;
  frame();
  assert.equal(calls, 3);
  resize();
  dispose();
  dispose.invalidate();
  assert.equal(frames.size, 0);
  useEditor.getState().setCamera({ x: 4, y: 5, zoom: 1 });
  fonts.dispatchEvent(new Event("loadingdone"));
  t.mock.timers.tick(10_000);
  assert.equal(frames.size, 0);
  assert.ok(disconnected >= 2);
  world.dispatchEvent(new Event("scroll"));
  assert.equal(frames.size, 0, "dispose quita el listener de scroll");
});

test("un scroll dentro del mundo invalida una vez por frame", (t) => {
  const frames = new Map<number, FrameRequestCallback>();
  let seq = 0;
  const original = new Map<string, PropertyDescriptor | undefined>();
  const replace = (name: string, value: unknown) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  replace("document", { fonts: new EventTarget() });
  replace("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
  replace("cancelAnimationFrame", (id: number) => frames.delete(id));
  replace("ResizeObserver", class { observe() {} disconnect() {} });
  replace("MutationObserver", class { observe() {} disconnect() {} });
  t.after(() => { for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
  } });
  const listeners: { type: string; options: unknown }[] = [];
  const world = Object.assign(new EventTarget(), { children: [] });
  const add = world.addEventListener.bind(world);
  world.addEventListener = (type: string, cb: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    listeners.push({ type, options });
    add(type, cb, options);
  };
  const viewport = Object.assign(new EventTarget(), { querySelector: () => world }) as unknown as HTMLElement;
  const frame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach((cb) => cb(0)); };
  let calls = 0;
  const dispose = observeCanvas(viewport, () => { calls++; }, { watchPresence: false });
  frame();
  assert.equal(calls, 1);
  const presence = useEditor.getState().presence;
  useEditor.setState({ presence: { ...presence } });
  useEditor.setState({ presence });
  assert.equal(frames.size, 0, "el overlay que ya midió en layout no repite la medida por presencia");
  assert.deepEqual(listeners.find((l) => l.type === "scroll")?.options, { capture: true, passive: true });
  for (let i = 0; i < 20; i++) world.dispatchEvent(new Event("scroll"));
  assert.equal(frames.size, 1, "20 eventos de scroll, un solo frame pendiente");
  frame();
  assert.equal(calls, 2);
  world.dispatchEvent(new Event("scroll"));
  frame();
  assert.equal(calls, 3);
  dispose();
});
