import { ChevronRight, FilePlus2, GitBranch, History, ImagePlus, Kanban, Keyboard, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Play, Puzzle, Redo2, Scan, Settings, Share2, SlidersHorizontal, Sparkles, Spline, Undo2, Users, type LucideIcon } from 'lucide-react';
import { type ReactNode } from 'react';
import { isIdeCanvas } from '../lib/ide.ts';
import { redo, undo } from '../services/net.ts';
import { openProviderSettings } from '../state/assets.ts';
import { openGeneralSettings } from '../state/editorPreferences.ts';
import { openHistory } from '../state/history.ts';
import { openNewDocument } from '../state/newDocument.ts';
import { openShare } from '../state/share.ts';
import { useEditor } from '../state/store.ts';
import { useDrawing } from '../state/drawing.ts';
import { toggleWhiteboard, useWhiteboard } from '../features/whiteboard/whiteboard.ts';
import { NO_DOC, OFFLINE } from '../features/commands/commandCatalog.ts';
import { SETTINGS_MENU_LABEL } from '../features/assets/providerSettingsModel.ts';
import { GENERAL_SETTINGS_MENU_LABEL, GENERAL_SETTINGS_TIP } from '../features/settings/generalSettingsModel.ts';
import type { CollaborationPanelKind } from '../features/collaboration/CollaborationMenu.tsx';
import { Button } from '../ui/arc/button/button.tsx';
import { Popover } from '../ui/Popover.tsx';
import { formatShortcut, isMac } from '../ui/tooltipModel.ts';
import styles from './TopBar.module.css';

export const headerActionsTrigger = () => document.querySelector<HTMLElement>('[data-jav-header-actions]') ?? undefined;
type Choose = (action: () => void) => void;

/** Motivos de «Vista y edición»: los mismos textos que la paleta ⌘K (`commandCatalog`), una sola fuente. */
export function viewActionReasons({ hasDoc, connected }: { hasDoc: boolean; connected: boolean }) {
  const noDoc = hasDoc ? undefined : NO_DOC;
  const offline = connected ? undefined : OFFLINE;
  return { undo: noDoc ?? offline, redo: noDoc ?? offline, fit: noDoc, board: noDoc };
}

function Action({ icon: Icon, label, shortcut, detail, disabled, onClick, newDocument = false, marker }: {
  icon: LucideIcon; label: string; shortcut?: string; detail?: string; disabled?: boolean; onClick: () => void; newDocument?: boolean; marker?: string;
}) {
  return <button type="button" role="menuitem" aria-label={label} aria-disabled={disabled || undefined}
    aria-keyshortcuts={shortcut} data-tip={detail} data-jav-new-document={newDocument ? '' : undefined} data-jav-menu-action={marker}
    className={styles.menuAction} onClick={() => { if (!disabled) onClick(); }}>
    <Icon size={15} aria-hidden /><span>{label}</span>
    {shortcut && <kbd>{formatShortcut(shortcut, isMac())}</kbd>}
  </button>;
}

function Category({ label, icon: Icon, closeRoot, children }: {
  label: string; icon: LucideIcon; closeRoot: () => void; children: (choose: Choose) => ReactNode;
}) {
  return <Popover side="right" align="left" label={label} className={styles.submenu}
    trigger={open => <button type="button" role="menuitem" aria-label={label} className={styles.category} data-open={open || undefined}
      onKeyDown={event => { if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); if (!open) event.currentTarget.click(); } }}>
      <Icon size={15} aria-hidden /><span>{label}</span><ChevronRight size={13} aria-hidden />
    </button>}>
    {closeChild => <div onKeyDown={event => { if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); closeChild(); } }}>
      <p className={styles.menuHeading}>{label}</p>
      {children(action => { closeChild(); closeRoot(); action(); })}
    </div>}
  </Popover>;
}

/** La cabecera expone cinco entradas; las acciones secundarias aparecen por intención. */
export function HeaderActions({ onCollaboration }: { onCollaboration: (panel: CollaborationPanelKind) => void }) {
  const panels = useEditor(s => s.panels);
  const connected = useEditor(s => s.connected);
  const zoom = useEditor(s => Math.round(s.camera.zoom * 100));
  const board = useWhiteboard();
  const hasDoc = useEditor(s => !!s.doc);
  const reasons = viewActionReasons({ hasDoc, connected });
  return <Popover label="Más acciones" className={styles.actionsMenu} trigger={open => <Button size="sm" variant="ghost"
    aria-label="Más acciones" aria-expanded={open} data-jav-more-trigger="" data-jav-header-actions="" data-jav-settings-trigger=""
    data-tip="Más acciones · Documento, diseño y ajustes" className={styles.shellButton}><MoreHorizontal size={15} aria-hidden /></Button>}>
    {closeRoot => <>
      <Category label="Diseñar" icon={Sparkles} closeRoot={closeRoot}>{choose => <>
        <Action icon={Sparkles} label="Herramientas IA" onClick={() => choose(() => {
          const opener = headerActionsTrigger(), id = useEditor.getState().docId;
          void import('../features/creative/launcher.tsx').then(m => { if (useEditor.getState().docId === id) m.openCreativeTools(opener); });
        })} />
        <Action icon={Spline} label="Motion" onClick={() => choose(() => {
          const opener = headerActionsTrigger(), snapshot = useEditor.getState();
          void import('../features/motion/launcher.tsx').then(m => { if (useEditor.getState().doc === snapshot.doc) m.openMotion(opener); });
        })} />
        <Action icon={Play} label="Jugar prototipo" onClick={() => choose(() => {
          const opener = headerActionsTrigger(), snapshot = useEditor.getState();
          void import('../features/prototype/launcher.tsx').then(m => { const now = useEditor.getState(); if (now.doc === snapshot.doc && now.docId === snapshot.docId) m.playPrototype(opener); });
        })} />
      </>}</Category>
      <Category label="Documento" icon={FilePlus2} closeRoot={closeRoot}>{choose => <>
        {!isIdeCanvas() && <Action icon={FilePlus2} label="Nuevo documento" newDocument disabled={!connected} detail={!connected ? OFFLINE : undefined} onClick={() => choose(() => openNewDocument(headerActionsTrigger()))} />}
        <Action icon={History} label="Historial y versiones" onClick={() => choose(() => openHistory(headerActionsTrigger()))} />
        <Action icon={Share2} label="Compartir snapshot" onClick={() => choose(() => openShare(headerActionsTrigger()))} />
      </>}</Category>
      <Category label="Vista y edición" icon={PanelLeftOpen} closeRoot={closeRoot}>{choose => <>
        <Action icon={Undo2} label="Deshacer" shortcut="Meta+Z" disabled={!!reasons.undo} detail={reasons.undo} onClick={() => choose(undo)} />
        <Action icon={Redo2} label="Rehacer" shortcut="Shift+Meta+Z" disabled={!!reasons.redo} detail={reasons.redo} onClick={() => choose(redo)} />
        <div className={styles.menuDivider} role="separator" />
        <Action icon={panels ? PanelLeftClose : PanelLeftOpen} label={panels ? 'Ocultar paneles' : 'Mostrar paneles'} shortcut="Meta+\\" onClick={() => choose(() => useEditor.getState().togglePanels())} />
        {/* Pen ha4WG: el carril Vista lleva Reglas; Pizarra entra desde aquí (y la paleta). Dentro, «Salir de pizarra» sigue en el carril. */}
        {!board && <Action icon={Kanban} label="Modo pizarra" marker="whiteboard" detail={reasons.board ?? "Notas y formas para planificar con el agente"} disabled={!!reasons.board} onClick={() => choose(() => { useDrawing.getState().setMode(null); toggleWhiteboard(); })} />}
        <Action icon={Scan} label={`Zoom ${zoom} %. Ajustar a pantalla`} shortcut="Shift+1" disabled={!!reasons.fit} detail={reasons.fit} onClick={() => choose(() => useEditor.getState().requestFit())} />
      </>}</Category>
      <Category label="Colaboración" icon={Users} closeRoot={closeRoot}>{choose => <>
        <Action icon={GitBranch} label="Ramas de documento" onClick={() => choose(() => onCollaboration('branches'))} />
        <Action icon={Users} label="Personas" onClick={() => choose(() => onCollaboration('people'))} />
        <Action icon={Puzzle} label="Plugins" onClick={() => choose(() => onCollaboration('plugins'))} />
      </>}</Category>
      <div className={styles.menuDivider} role="separator" />
      <Category label="Ajustes" icon={Settings} closeRoot={closeRoot}>{choose => <>
        <Action icon={SlidersHorizontal} label={GENERAL_SETTINGS_MENU_LABEL} detail={GENERAL_SETTINGS_TIP} onClick={() => choose(() => openGeneralSettings(headerActionsTrigger()))} />
        <Action icon={ImagePlus} label={SETTINGS_MENU_LABEL} disabled={!connected} detail={!connected ? OFFLINE : undefined} onClick={() => choose(() => openProviderSettings(headerActionsTrigger()))} />
        <Action icon={Keyboard} label="Atajos de teclado" shortcut="?" onClick={() => choose(() => useEditor.setState({ shortcutsOpen: true }))} />
      </>}</Category>
    </>}
  </Popover>;
}
