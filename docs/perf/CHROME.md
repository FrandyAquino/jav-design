# Chrome del editor: paneles, bordes y pestañas (2026-12-14)

Medido con `scripts/perf/panel-probe.ts` (Chrome sin ventana, build de producción, documento sintético `sizedDoc`).
Los números son milisegundos de hilo principal por fotograma (p50); el suelo de la sonda es ~1 ms. No hay medida en
Electron ni con documentos reales.

## Qué pasaba

1. **El lienzo compartía árbol de pintura con el chrome.** Cualquier fotograma, aunque solo cambiara un color fuera
   del lienzo, hacía que Blink recorriera en `Paint` todos los nodos montados, y cualquier cambio de layout o de
   transformación repetía `Layerize` sobre todos sus trozos. Sin JavaScript de la app de por medio (`--micro`):
   con 10 000 nodos, 7,2 ms un cambio de color de una caja de 20 px y 12,5 ms un cambio de 1 px de ancho.
2. **Arrastrar un borde redimensionaba `<main>` en cada fotograma**: cambia el recorte del lienzo, se repinta entero
   y además se re-renderizan `Canvas`, `Overlay` y las etiquetas (su `ResizeObserver`).
3. **El ancho vivía en estado de React** (`usePanelWidth`): cada fotograma re-renderizaba el panel completo
   (inspector, árbol de capas o barra del navegador).

## Qué se cambió

- `app/App.tsx`: `<main>` es una capa de composición propia y contenida (`contain: strict`, `isolation`,
  `will-change: transform`). La capa es `<main>`, no el mundo: el mundo sigue rasterizándose a su escala al hacer zoom.
- `ui/ResizeHandle.tsx`: durante el arrastre el ancho va en propiedades CSS del gesto (`--panel-drag-width`,
  `--panel-drag-overlap`, reglas `[data-panel-resizing]` de `styles.css`) y el panel solapa a sus vecinos con el
  margen opuesto; el lienzo no cambia de tamaño hasta soltar, y entonces hay un único cambio de estado. El `width`
  en línea sigue siendo de React. Las propiedades están registradas como no heredadas: heredadas, cada fotograma
  recalculaba el estilo de todo el panel (6,5 → 9 ms con 10 000 nodos).
- `features/capture/CaptureViewSlot.tsx`: durante un arrastre no mide ni recalcula su ancho disponible (lo hace al
  terminar el gesto) y pasa al separador su rango efectivo, no el recordado.

## Resultado

| Gesto | 2 000 nodos antes* | después | 10 000 nodos antes | después |
|---|---|---|---|---|
| Borde del panel de capas | 10 | 3,0 | 40 | 6,4 |
| Borde del panel derecho | 9,5 | 2,8 | 35 | 6,8 |
| Borde del navegador integrado | 7,5 | 2,3 | 21 | 6,7 |
| Panel derecho con navegador abierto | 12,6 | 2,3 | 41 | 6,5 |
| Micro: color de una caja ajena al lienzo | 1,6 | — | 7,2 | 1,75 |
| Micro: 1 px de ancho de una caja ajena | 2,8 | — | 12,5 | 5,9 |

\* «Antes» de 2 000 nodos, con build sin minificar. El JavaScript por fotograma del arrastre pasó de 2–6 ms a ~0,1 ms
(1,6 ms en el navegador integrado, cuya barra se adapta al ancho).

## Lo que queda

- **`Layerize` sigue creciendo con los nodos montados** (~4–5 ms por fotograma con 10 000) en cualquier fotograma que
  cambie layout. Bajarlo exige menos trozos de pintura por nodo (14 000 de 20 000 elementos del mundo son
  posicionados) o montar menos nodos; no se ha tocado.
- **Pestañas** (sin tocar; 2 000 nodos, en caliente): Diapositivas 73–80 ms, Librerías 34–38, Variables y Código
  24–30, el resto 18–29. Montan y desmontan su contenido en cada cambio y `reveal` de `ui/arc/tabs/tabs.tsx` fuerza
  layout.
- Al encoger un panel, la franja que libera muestra el fondo hasta soltar; al soltar, el lienzo se ajusta una vez.

## Cómo repetirlo

```
npm run build
npx tsx scripts/perf/panel-probe.ts --dist dist --nodes 10000            # arrastres y pestañas
npx tsx scripts/perf/panel-probe.ts --dist dist --nodes 10000 --micro     # coste de un fotograma ajeno al lienzo
```

`--trace` desglosa por etapa de Blink, `--only-resize` omite las pestañas y `--css "<reglas>"` prueba estilos sin
tocar el producto.
