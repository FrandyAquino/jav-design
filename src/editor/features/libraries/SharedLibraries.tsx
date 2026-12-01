import { Boxes, Check, ChevronRight, Component, Link2Off, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { libraryUnits, MAX_UNITS_LISTED } from "../../../core/library/shared.ts";
import { locate } from "../../../core/model/tree.ts";
import {
  getSharedLibraries,
  loadUnits,
  publishLibrary,
  reconnectLibrary,
  refreshLibraries,
  removeLibrary,
  SELF_KEY,
  startLibrariesWatch,
  subscribeSharedLibraries,
  unpublishLibrary,
  updateLibrary,
  insertFromLibrary,
  type UnitsState,
} from "../../state/libraries.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { insertLibraryItem } from "./insert.ts";
import {
  actionBlocker,
  availableRows,
  BLOCK_AVAILABLE,
  BLOCK_LINKED,
  BLOCK_SELF,
  EMPTY_FOLDER,
  folderEmpty,
  INSERT_LABEL,
  insertTarget,
  LIST_ERROR,
  linkRows,
  NO_OTHER_LIBRARIES,
  PUBLISH_LABEL,
  reconnectOptions,
  RECONNECT_LABEL,
  REMOVE_CONFIRM,
  REMOVE_LABEL,
  removeConfirmText,
  RETRY_LABEL,
  selfBlock,
  UNSHARE_CONFIRM,
  UNSHARE_LABEL,
  unitsNote,
  UPDATE_LABEL,
  UPDATING_LABEL,
  type AvailableRow,
  type LinkRow,
} from "./sharedLibrariesModel.ts";

/** Spec 032 · D12: sección «Librerías compartidas» del panel Librerías. Solo pinta: la lógica está en el modelo y el estado. */

const HEADING = "px-0.5 text-[11px] font-semibold text-muted";
const FIELD_BUTTON =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-field";
const TEXT_ACTION = "text-[11px] text-accent-soft hover:underline aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:no-underline";

/** Inserta una instancia de la copia `copyId` en el centro de la vista (lote «Insertar componente») y la selecciona. */
function insertCopy(copyId: string) {
  const doc = useEditor.getState().doc;
  const node = doc ? locate(doc, copyId)?.node : null;
  const target = node ? insertTarget(node) : null;
  if (target) void insertLibraryItem({ kind: "component", ref: target.ref, name: target.name });
}

function Skeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-7 rounded-md bg-field/60" />
      ))}
    </div>
  );
}

/** Acción de dos clics: el primero pide confirmación; Esc o perder el foco cancelan. */
function ConfirmAction({ label, confirm, blocker, danger, onConfirm }: { label: string; confirm: string; blocker: string | null; danger?: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      aria-disabled={blocker ? "true" : undefined}
      data-tip={blocker ?? (asking ? confirm : undefined)}
      onClick={() => {
        if (blocker) return;
        if (!asking) return setAsking(true);
        setAsking(false);
        onConfirm();
      }}
      onBlur={() => setAsking(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && asking) {
          e.preventDefault();
          e.stopPropagation();
          setAsking(false);
        }
      }}
      className={`min-w-0 truncate text-left ${TEXT_ACTION} ${asking && danger ? "text-danger" : ""}`}
    >
      {asking ? confirm : label}
    </button>
  );
}

function UnitsList({ units, total, blocker, onInsert, onRetry }: { units: UnitsState | undefined; total: number; blocker: string | null; onInsert: (id: string, name: string) => void; onRetry: () => void }) {
  if (!units || (units.phase === "loading" && !units.items.length)) return <Skeleton />;
  if (units.phase === "error") {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-danger">
        <span role="alert">{units.error}</span>
        <button type="button" onClick={onRetry} className={TEXT_ACTION}>
          {RETRY_LABEL}
        </button>
      </p>
    );
  }
  const note = unitsNote(Math.min(units.items.length, MAX_UNITS_LISTED), Math.max(total, units.total));
  return (
    <>
      <ul className="flex max-h-[320px] flex-col overflow-y-auto">
        {units.items.map((u) => (
          <li key={u.id} className="flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-1 pl-1.5 hover:bg-field">
            {u.kind === "set" ? <Boxes size={12} aria-hidden className="shrink-0 text-component" /> : <Component size={12} aria-hidden className="shrink-0 text-component" />}
            <span className="min-w-0 flex-1 truncate text-[12px] text-fg" data-tip={u.name}>
              {u.name}
            </span>
            <button
              type="button"
              aria-label={`${INSERT_LABEL} «${u.name}»`}
              aria-disabled={blocker ? "true" : undefined}
              data-tip={blocker ?? undefined}
              onClick={() => !blocker && onInsert(u.id, u.name)}
              className={`shrink-0 px-1 ${TEXT_ACTION}`}
            >
              {INSERT_LABEL}
            </button>
          </li>
        ))}
      </ul>
      {note && <p className="px-1.5 text-[11px] text-muted">{note}</p>}
    </>
  );
}

/** Fila desplegable (vínculo o disponible): chevron + nombre + estado; debajo, sus unidades. */
function Row({ name, children, expanded, onToggle, body, extra }: { name: string; children: ReactNode; expanded: boolean; onToggle: () => void; body: ReactNode; extra?: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col">
      {/* Bajo 260 px el estado (order-last + basis-full) baja a una línea propia. */}
      <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-1.5 py-0.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`Componentes de «${name}»`}
          onClick={onToggle}
          className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md pr-1 text-left text-[12px] text-fg hover:bg-field"
        >
          <ChevronRight size={11} aria-hidden className={`shrink-0 text-muted transition-transform duration-150 ease-jav-out motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`} />
          <span className="min-w-0 truncate" data-tip={name}>
            {name}
          </span>
        </button>
        {children}
      </div>
      {extra}
      {expanded && <div className="flex flex-col gap-1 pb-1 pl-3">{body}</div>}
    </li>
  );
}

function ReconnectMenu({ options, blocker, onPick }: { options: { docId: string; name: string; hint: string; disabled: string | null }[]; blocker: string | null; onPick: (docId: string) => void }) {
  if (blocker) {
    return (
      <button type="button" aria-disabled="true" data-tip={blocker} className={TEXT_ACTION}>
        {RECONNECT_LABEL}
      </button>
    );
  }
  return (
    <Popover
      label="Reconectar con"
      align="right"
      className="w-[200px]"
      trigger={() => (
        <button type="button" className={TEXT_ACTION}>
          {RECONNECT_LABEL}
        </button>
      )}
    >
      {(close) =>
        options.length === 0 ? (
          <button type="button" role="menuitem" aria-disabled="true" data-tip={NO_OTHER_LIBRARIES} className="flex h-7 w-full cursor-not-allowed items-center rounded-md px-2.5 text-left text-[12px] text-muted opacity-50">
            <span className="truncate">{NO_OTHER_LIBRARIES}</span>
          </button>
        ) : (
          options.map((o) => (
            <button
              key={o.docId}
              type="button"
              role="menuitem"
              aria-disabled={o.disabled ? "true" : undefined}
              data-tip={o.disabled ?? undefined}
              onClick={() => {
                if (o.disabled) return;
                close();
                onPick(o.docId);
              }}
              className={`flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-[12px] ${o.disabled ? "cursor-not-allowed text-muted opacity-50" : "text-fg transition-colors duration-150 hover:bg-field motion-reduce:transition-none"}`}
            >
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              <span className="max-w-[72px] shrink-0 truncate font-mono text-[11px] text-muted">{o.hint}</span>
            </button>
          ))
        )
      }
    </Popover>
  );
}

const STATUS_CLASS: Record<LinkRow["tone"], string> = { ok: "text-muted", changes: "text-fg", danger: "text-danger", muted: "text-muted" };

function StatusLine({ row }: { row: LinkRow }) {
  if (!row.text) return null;
  const icon =
    row.tone === "ok" ? <Check size={12} aria-hidden className="shrink-0 text-ok" /> :
    row.tone === "changes" ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" /> :
    row.state === "missing" || row.state === "unpublished" ? <Link2Off size={12} aria-hidden className="shrink-0" /> : null;
  return (
    <span role="status" className={`order-last flex min-w-0 basis-full items-center gap-1 pl-4 text-[11px] @[260px]:order-none @[260px]:basis-auto @[260px]:pl-0 ${STATUS_CLASS[row.tone]}`}>
      {icon}
      <span className="min-w-0 truncate" data-tip={row.text}>
        {row.text}
      </span>
    </span>
  );
}

const NONE_EXPANDED: Record<string, boolean> = {};

export function SharedLibraries() {
  const s = useSyncExternalStore(subscribeSharedLibraries, getSharedLibraries);
  const doc = useEditor((st) => st.doc);
  const docId = useEditor((st) => st.docId);
  const connected = useEditor((st) => st.connected);
  // Lo desplegado es de cada documento: se guarda con su docId y al cambiar de documento se ve vacío.
  const [open, setOpen] = useState<{ docId: string; keys: Record<string, boolean> }>({ docId, keys: {} });
  const expanded = open.docId === docId ? open.keys : NONE_EXPANDED;

  useEffect(() => startLibrariesWatch(), []);

  const reply = s.docId === docId ? s.reply : null;
  const units = useMemo(() => (doc ? libraryUnits(doc).length : 0), [doc]);
  const rows = useMemo(() => (doc ? linkRows(doc, reply?.links ?? [], reply?.available ?? []) : []), [doc, reply]);
  const available = useMemo(() => (doc ? availableRows(doc, docId, reply?.available ?? [], connected) : []), [doc, docId, reply, connected]);
  if (!doc) return null;

  const blocker = actionBlocker(connected);
  const self = selfBlock(doc, units);
  const selfBusy = !!s.busy[SELF_KEY];

  const toggle = (key: string, library: string) => {
    const next = !expanded[key];
    setOpen({ docId, keys: { ...expanded, [key]: next } });
    if (next && s.units[library]?.phase !== "ready") void loadUnits(library);
  };

  if (s.phase === "loading" && !reply) {
    return (
      <div className="px-3 pt-1" aria-busy="true">
        <Skeleton />
      </div>
    );
  }

  const linkBody = (row: LinkRow) => (
    <>
      <UnitsList
        units={s.units[row.docId]}
        total={0}
        blocker={blocker ?? (s.busy[row.id] ? UPDATING_LABEL : null)}
        onRetry={() => void loadUnits(row.docId)}
        onInsert={(id, name) => void insertFromLibrary({ libraryId: row.id, docId: row.docId, libraryName: row.name, unit: { id, name } }, insertCopy)}
      />
      {!row.secondary.includes("remove") && (
        <div className="px-1.5">
          <ConfirmAction label={REMOVE_LABEL} confirm={removeConfirmText(row.name, row)} blocker={blocker} danger onConfirm={() => void removeLibrary(row.id)} />
        </div>
      )}
    </>
  );

  const availableBody = (row: AvailableRow) => (
    <UnitsList
      units={s.units[row.docId]}
      total={row.units}
      blocker={row.blocker ?? (s.busy[row.id] ? UPDATING_LABEL : null)}
      onRetry={() => void loadUnits(row.docId)}
      onInsert={(id, name) => void insertFromLibrary({ libraryId: row.id, docId: row.docId, libraryName: row.name, unit: { id, name } }, insertCopy)}
    />
  );

  return (
    <div className="@container flex flex-col gap-3 px-3 pt-1">
      {s.phase === "error" && !reply && (
        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-danger">
          <span role="alert">{LIST_ERROR}</span>
          <button type="button" onClick={() => void refreshLibraries()} className={TEXT_ACTION}>
            {RETRY_LABEL}
          </button>
        </p>
      )}

      <section aria-label={BLOCK_SELF} className="flex flex-col gap-1.5">
        <h3 className={HEADING}>{BLOCK_SELF}</h3>
        <p className="px-0.5 text-[11px] leading-snug text-muted">{self.note}</p>
        {self.published ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-0.5">
            <span className="flex min-w-0 items-center gap-1 text-[12px] text-fg">
              <Check size={12} aria-hidden className="shrink-0 text-ok" />
              <span className="truncate">{self.status}</span>
            </span>
            <ConfirmAction label={UNSHARE_LABEL} confirm={UNSHARE_CONFIRM} blocker={blocker ?? (selfBusy ? UPDATING_LABEL : null)} danger onConfirm={() => void unpublishLibrary()} />
          </div>
        ) : (
          <button
            type="button"
            aria-disabled={blocker || selfBusy ? "true" : undefined}
            aria-busy={selfBusy || undefined}
            data-tip={blocker ?? undefined}
            onClick={() => !blocker && !selfBusy && void publishLibrary()}
            className={`${FIELD_BUTTON} self-start`}
          >
            {PUBLISH_LABEL}
          </button>
        )}
      </section>

      {rows.length > 0 && (
        <section aria-label={BLOCK_LINKED} className="flex flex-col gap-0.5">
          <h3 className={HEADING}>{BLOCK_LINKED}</h3>
          <ul className="flex flex-col">
            {rows.map((row) => {
              const busy = s.busy[row.id];
              const options = reconnectOptions(doc, docId, row.id, reply?.available ?? []);
              return (
                <Row
                  key={row.id}
                  name={row.name}
                  expanded={!!expanded[row.id]}
                  onToggle={() => toggle(row.id, row.docId)}
                  body={linkBody(row)}
                  extra={
                    row.secondary.length > 0 && (
                      <div className="flex min-w-0 items-center gap-3 pb-1 pl-4">
                        {row.secondary.includes("reconnect") && <ReconnectMenu options={options} blocker={blocker} onPick={(to) => void reconnectLibrary(row.id, to)} />}
                        {row.secondary.includes("remove") && (
                          <ConfirmAction label={REMOVE_LABEL} confirm={row.instances ? removeConfirmText(row.name, row) : REMOVE_CONFIRM} blocker={blocker ?? (busy ? UPDATING_LABEL : null)} danger onConfirm={() => void removeLibrary(row.id)} />
                        )}
                      </div>
                    )
                  }
                >
                  <StatusLine row={row} />
                  {row.primary === "update" && (
                    <button
                      type="button"
                      aria-busy={busy === "update" || undefined}
                      aria-disabled={blocker || busy ? "true" : undefined}
                      data-tip={blocker ?? undefined}
                      onClick={() => !blocker && !busy && void updateLibrary(row.id, row.name)}
                      className={FIELD_BUTTON}
                    >
                      <RefreshCw size={12} aria-hidden className="shrink-0" />
                      {busy === "update" ? UPDATING_LABEL : UPDATE_LABEL}
                    </button>
                  )}
                </Row>
              );
            })}
          </ul>
        </section>
      )}

      {(available.length > 0 || folderEmpty(doc, docId, reply)) && (
        <section aria-label={BLOCK_AVAILABLE} className="flex flex-col gap-0.5">
          <h3 className={HEADING}>{BLOCK_AVAILABLE}</h3>
          {available.length === 0 ? (
            <p className="px-0.5 text-[11px] leading-snug text-muted">{EMPTY_FOLDER}</p>
          ) : (
            <ul className="flex flex-col">
              {available.map((row) => (
                <Row key={row.docId} name={row.name} expanded={!!expanded[row.docId]} onToggle={() => toggle(row.docId, row.docId)} body={availableBody(row)}>
                  <span className="order-last basis-full truncate pl-4 text-[11px] text-muted @[260px]:order-none @[260px]:basis-auto @[260px]:pl-0">
                    {row.meta}
                    {row.duplicate && <span className="font-mono"> · {row.docId}</span>}
                  </span>
                </Row>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
