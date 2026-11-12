import type { Interaction } from '../../../core/model/interactiveStates.ts';

/** Listeners delegados estables al repintar variantes; sin capturar puntero ni reemplazar foco. */
export function installInteractiveEvents(stage: HTMLElement, update: (id: string, patch: Interaction) => void, activate: (target: Element) => void) {
  const win = stage.ownerDocument.defaultView!;
  let pointer: { id: number; key: string } | null = null;
  let keyboard: { key: string; id: string; state: boolean } | null = null;
  let suppressUntil = 0;
  let generation = 0, disposed = false;
  const elements = (target: EventTarget | null) => {
    const out: HTMLElement[] = [];
    let el = target instanceof Element ? target : null;
    while (el && stage.contains(el)) {
      if (el.closest('[data-active="false"]')) break;
      if (el instanceof HTMLElement && el.hasAttribute('data-prototype-state')) out.push(el);
      el = el.parentElement;
    }
    return out;
  };
  const button = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>('[data-prototype-state],[data-prototype-click]') : null;
  const clearPointer = () => { if (pointer) update(pointer.key, { pressed: false }); pointer = null; };
  const clearKeyboard = () => {
    if (!keyboard) return;
    if (keyboard.state) update(keyboard.id, { pressed: false });
    keyboard = null; suppressUntil = 0;
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    for (const el of elements(e.target)) if (!(e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) update(el.dataset.javId!, { hover: true });
  };
  const out = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    for (const el of elements(e.target)) if (!(e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) update(el.dataset.javId!, { hover: false });
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary) return;
    suppressUntil = 0;
    const el = elements(e.target)[0];
    if (!el) return;
    clearPointer(); pointer = { id: e.pointerId, key: el.dataset.javId! };
    update(pointer.key, { pressed: true }); el.focus({ preventScroll: true });
  };
  const up = (e: PointerEvent) => { if (pointer?.id === e.pointerId) clearPointer(); };
  const focus = (e: FocusEvent) => { const el = elements(e.target)[0]; if (el) update(el.dataset.javId!, { focus: true }); };
  const blur = (e: FocusEvent) => {
    const el = button(e.target), id = el?.dataset.javId, state = el?.hasAttribute('data-prototype-state');
    const token = generation;
    // React puede sustituir el host y restaurar el foco en su layout effect en el mismo commit.
    win.queueMicrotask(() => {
      if (disposed || token !== generation || !id) return;
      const current = button(stage.ownerDocument.activeElement);
      if (current?.dataset.javId === id && stage.contains(current)) return;
      if (state) update(id, { focus: false, pressed: false });
      if (keyboard?.id === id) clearKeyboard();
      if (pointer?.key === id) clearPointer();
    });
  };
  const keydown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = button(e.target);
    if (!el || !stage.contains(el) || el.closest('[inert]')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat || keyboard) return;
    suppressUntil = Infinity; keyboard = { key: e.key, id: el.dataset.javId!, state: el.hasAttribute('data-prototype-state') };
    if (el.hasAttribute('data-prototype-state')) update(el.dataset.javId!, { pressed: true });
  };
  const keyup = (e: KeyboardEvent) => {
    if (!keyboard || e.key !== keyboard.key) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const id = keyboard.id;
    const el = [...stage.querySelectorAll<HTMLElement>('[data-jav-id]')].find(n=>n.dataset.javId===id && !n.closest('[inert]'));
    clearKeyboard();
    suppressUntil = win.performance.now() + 250;
    if (el?.isConnected && stage.ownerDocument.activeElement === el) activate(el);
  };
  const click = (e: MouseEvent) => { if (win.performance.now() < suppressUntil && e.detail === 0) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const windowBlur = () => { clearPointer(); clearKeyboard(); suppressUntil = 0; for (const el of stage.querySelectorAll<HTMLElement>('[data-prototype-state]')) update(el.dataset.javId!, { hover: false, pressed: false, focus: false }); };
  stage.addEventListener('pointerover', over); stage.addEventListener('pointerout', out); stage.addEventListener('pointerdown', down);
  stage.addEventListener('focusin', focus); stage.addEventListener('focusout', blur); stage.addEventListener('click', click, true);
  win.addEventListener('pointerup', up, true); win.addEventListener('pointercancel', up, true); win.addEventListener('lostpointercapture', up, true);
  win.addEventListener('keydown', keydown, true); win.addEventListener('keyup', keyup, true); win.addEventListener('blur', windowBlur);
  const dispose = () => {
    disposed = true; generation++;
    stage.removeEventListener('pointerover', over); stage.removeEventListener('pointerout', out); stage.removeEventListener('pointerdown', down);
    stage.removeEventListener('focusin', focus); stage.removeEventListener('focusout', blur); stage.removeEventListener('click', click, true);
    win.removeEventListener('pointerup', up, true); win.removeEventListener('pointercancel', up, true); win.removeEventListener('lostpointercapture', up, true);
    win.removeEventListener('keydown', keydown, true); win.removeEventListener('keyup', keyup, true); win.removeEventListener('blur', windowBlur);
    pointer = null; keyboard = null;
  };
  return Object.assign(dispose, { reset() {
    generation++;
    // Un keyup puede navegar antes de que el navegador emita su clic de compatibilidad.
    const until = Number.isFinite(suppressUntil) ? suppressUntil : 0;
    clearPointer(); clearKeyboard(); suppressUntil = until;
  } });
}
