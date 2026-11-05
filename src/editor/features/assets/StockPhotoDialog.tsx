import { Search } from "lucide-react";
import { useRef, useSyncExternalStore } from "react";
import { ASSET_LIMITS, UNSPLASH_HOME } from "../../../core/assets/assets.ts";
import {
  getAssets,
  insertStockPhoto,
  searchStock,
  setStockOrientation,
  setStockQuery,
  subscribeAssets,
  type StockOrientationChoice,
  type StockPhotoView,
} from "../../state/assets.ts";
import { Segmented } from "../../ui/fields.tsx";
import { STOCK_HELP, STOCK_INITIAL, STOCK_NO_KEY, STOCK_RATE, STOCK_SEARCHING, hasMoreStock, stockEmptyText, stockPhotoLabel, stockView } from "./assetsModel.ts";
import { DialogShell, FIELD, LABEL, NOTE, OpenSettingsButton } from "./GenerateImageDialog.tsx";

const ORIENTATIONS: { value: StockOrientationChoice; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "landscape", label: "Horizontal" },
  { value: "portrait", label: "Vertical" },
  { value: "squarish", label: "Cuadrada" },
];

const LINK = "text-accent-soft underline-offset-2 hover:underline";
const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;
const GRID = "grid grid-cols-2 gap-2 @[380px]:grid-cols-3";
const PULSE_CELL = "aspect-[4/3] rounded-md bg-field animate-pulse motion-reduce:animate-none";

function PhotoCell({ photo }: { photo: StockPhotoView }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <button
        type="button"
        aria-label={stockPhotoLabel(photo.photographer, photo.description)}
        onClick={() => insertStockPhoto(photo.photoId)}
        style={photo.color ? { backgroundColor: photo.color } : undefined}
        className="aspect-[4/3] overflow-hidden rounded-md bg-field outline-offset-2 transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
      >
        {photo.thumb && <img src={photo.thumb} alt="" draggable={false} className="size-full object-cover" />}
      </button>
      <a href={photo.profileUrl} {...EXTERNAL} data-tip={photo.photographer} className={`min-w-0 truncate text-[11px] ${LINK}`}>
        {photo.photographer}
      </a>
    </div>
  );
}

/** «Insertar imagen» › «Fotos de Unsplash…» (§ Fotos de Unsplash). Montado en `InsertImageMenu`. */
export function StockPhotoDialog() {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const input = useRef<HTMLInputElement>(null);
  const stock = s.stock;
  const view = stockView(stock, s.status);
  const more = hasMoreStock(stock);
  const searching = stock.phase === "loading";

  return (
    <DialogShell id="asset-stock" title="Fotos de Unsplash" width="w-[min(560px,100%)]" describedBy="asset-stock-help" initialFocus={input} openSeq={s.openSeq}>
      {view === "nokey" ? (
        <div className="flex flex-col items-start gap-3 p-4">
          <p id="asset-stock-help" className="text-[12px] leading-relaxed text-muted-hi">
            {STOCK_NO_KEY}
          </p>
          <OpenSettingsButton />
        </div>
      ) : (
        <div className="flex shrink-0 flex-col gap-3 p-4">
          <form
            noValidate
            role="search"
            className="flex flex-col gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              searchStock();
            }}
          >
            <label htmlFor="asset-stock-query" className={LABEL}>
              Buscar fotos
            </label>
            <div className="relative">
              <Search size={13} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted" />
              <input
                ref={input}
                id="asset-stock-query"
                type="search"
                autoComplete="off"
                maxLength={ASSET_LIMITS.queryChars}
                placeholder="oficina, montaña, café…"
                value={stock.query}
                data-tip-key="↵"
                onChange={(e) => setStockQuery(e.target.value)}
                className={`${FIELD} pl-7`}
              />
            </div>
          </form>
          <div className="flex flex-col gap-1">
            <span className={LABEL}>Orientación</span>
            <Segmented label="Orientación" value={stock.orientation} options={ORIENTATIONS} onChange={setStockOrientation} />
          </div>
          <p id="asset-stock-help" className={NOTE}>
            {STOCK_HELP}
          </p>
          <div className="min-h-[120px]">
            {view === "initial" && <p className="py-6 text-center text-[12px] text-muted">{STOCK_INITIAL}</p>}
            {view === "loading" && (
              <div aria-hidden className={GRID}>
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className={PULSE_CELL} />
                ))}
              </div>
            )}
            {view === "empty" && <p className="py-6 text-center text-[12px] break-words text-muted">{stockEmptyText(stock.searched)}</p>}
            {view === "rate" && (
              <p role="alert" className="py-6 text-center text-[12px] text-danger">
                {STOCK_RATE}
              </p>
            )}
            {view === "error" && (
              <p role="alert" className="py-6 text-center text-[12px] break-words text-danger">
                {stock.error}
              </p>
            )}
            {view === "results" && (
              <>
                <ul className={GRID} aria-label="Fotos encontradas">
                  {stock.results.map((p) => (
                    <li key={p.photoId} className="min-w-0">
                      <PhotoCell photo={p} />
                    </li>
                  ))}
                  {stock.loadingMore && Array.from({ length: 3 }, (_, i) => <li key={`more-${i}`} aria-hidden className={PULSE_CELL} />)}
                </ul>
                {/* Error al pedir más: los resultados se quedan y el motivo va debajo. */}
                {stock.phase === "error" && stock.error && (
                  <p role="alert" className="mt-2 text-[12px] break-words text-danger">
                    {stock.error}
                  </p>
                )}
              </>
            )}
          </div>
          {/* Montada siempre: los lectores anuncian «Buscando…» al empezar. */}
          <span role="status" aria-live="polite" className="sr-only">
            {searching ? STOCK_SEARCHING : ""}
          </span>
        </div>
      )}
      <footer className="flex min-h-12 shrink-0 items-center gap-2 border-t border-line p-3">
        <p className="min-w-0 flex-1 text-[11px] text-muted">
          Fotos de{" "}
          <a href={UNSPLASH_HOME} {...EXTERNAL} className={LINK}>
            Unsplash
          </a>
        </p>
        {more && (
          <button
            type="button"
            onClick={() => searchStock(true)}
            className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
          >
            Más resultados
          </button>
        )}
      </footer>
    </DialogShell>
  );
}
