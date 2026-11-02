# 029 · Presentaciones (Sprint 4.3)

Los frames de nivel superior de una página son diapositivas: panel de diapositivas, modo presentar (⌘↵) a
pantalla completa y PDF multipágina con el exportador de la spec 027. Modo rápido de la fábrica.

## Decisiones

- **D1 · Qué es una diapositiva.** Cada raíz `frame` visible de la página activa, en el orden de capas
  (el mismo de `page.children`), sin dato nuevo en el documento. Lógica pura en
  `editor/lib/slides.ts` (la usan panel, presentador y la exportación de `state/`): `slidesOf(doc, pageId): Slide[]` (`{ id, name, index, width, height }`),
  `startSlide(slides, selection)` (la raíz seleccionada o la que contiene la selección; si no, la primera) y
  `stepSlide(index, delta, count)` (acotado, sin dar la vuelta).
- **D2 · Panel de diapositivas.** Pestaña «Diapositivas» junto a Capas/Páginas en el panel izquierdo: número,
  miniatura (el frame renderizado con el mismo `NodeView`, escalado con `transform`, sin eventos) y nombre.
  Clic selecciona y centra; arrastrar reordena con una op `move` (un ⌘Z); botón «Presentar» y «PDF». Página
  sin frames: estado vacío que explica que cada frame de primer nivel es una diapositiva.
- **D3 · Presentar.** ⌘↵ / Ctrl+↵ con el foco fuera de campos editables (el compositor del chat conserva su ⌘↵
  de interrumpir) y el botón del panel. Capa a pantalla completa (`requestFullscreen` sobre el contenedor; si se
  niega, ocupa la ventana igual) con fondo negro y la diapositiva escalada para caber (sin deformar, centrada).
  Teclas: → ↓ espacio PágAv siguiente, ← ↑ PágRe anterior, Inicio/Fin, Esc sale (también al salir de pantalla
  completa); clic avanza. Contador discreto «3 / 12» que se oculta tras 2 s sin mover el ratón. Sin edición ni
  overlays; respeta `prefers-reduced-motion` (sin transición entre diapositivas).
- **D4 · PDF.** «Presentación (PDF)» en el menú Exportar y en el panel: cada diapositiva con la captura JPEG de
  la 027 a 2× (`screenshot({ id, page, scale: 2, format: "jpeg" })`), una página por diapositiva con
  `imagesToPdf`, nombre `exportFileName(<documento · página>, { format: "pdf", scale: 1 })`. En serie, con
  progreso «Exportando 3/12…» y cancelable; tope de 200 diapositivas.

## Contrato (cada tarea implementa lo suyo y usa lo de las otras)

```ts
// editor/lib/slides.ts (T1)
export interface Slide { id: string; name: string; index: number; width: number; height: number }
export function slidesOf(doc: JavDocument, pageId: string): Slide[];
export function startSlide(doc: JavDocument, slides: readonly Slide[], selection: readonly string[]): number;
export function stepSlide(index: number, delta: number, count: number): number;
// editor/state/presentation.ts (T2) — el store guarda `presenting: { pageId: string; index: number } | null`
export function startPresentation(pageId?: string): void; // sin diapositivas: aviso y no hace nada
export function stopPresentation(): void;
// editor/state/exportImage.ts (T3)
export async function downloadPresentationPdf(pageId?: string): Promise<boolean>;
export function cancelPresentationPdf(): void;
```

## Tareas (archivos disjuntos)

| Tarea | Archivos |
|---|---|
| T1 panel | `editor/lib/slides.ts`, `editor/features/slides/SlidesPanel.tsx` (nuevos), `features/layers/LayersPanel.tsx` (pestaña) + `tests/editor/lib/slides.test.ts` |
| T2 presentar | `editor/features/slides/Presenter.tsx`, `presenterModel.ts`, `editor/state/presentation.ts` (nuevos), `state/store.ts` (`presenting`), `app/App.tsx` (atajo y montaje), `app/ShortcutsDialog.tsx` + `tests/editor/features/slides/presenterModel.test.ts` |
| T3 PDF | `editor/state/exportImage.ts` (`downloadPresentationPdf`), `app/TopBar.tsx` + `tests/editor/state/exportImage.test.ts` |
