import { useRef, type ComponentProps, type ReactNode } from "react";
import { Dialog, DialogContent } from "./arc/dialog/dialog.tsx";

type ContentProps = ComponentProps<typeof DialogContent>;
type Props = Omit<ContentProps, "title" | "children" | "header" | "onOpenAutoFocus" | "onCloseAutoFocus" | "onEscapeKeyDown" | "onPointerDownOutside"> & {
  open: boolean;
  title: string;
  children: ReactNode;
  onDismiss: () => void;
  onEscape?: () => void;
  dismissOutside?: boolean;
  initialFocus?: () => HTMLElement | null;
  returnFocus?: () => void;
  width?: number;
  maxHeight?: number;
};

/** Una sola pila de foco/Escape de Arc/Radix; cada feature conserva sus guardas y acciones. */
export function EditorDialog({ open, title, children, onDismiss, onEscape = onDismiss, dismissOutside = true,
  initialFocus, returnFocus, width = 440, maxHeight, style, className, ...props }: Props) {
  const opener = useRef<HTMLElement | null>(null);
  return <Dialog open={open} onOpenChange={(next) => { if (!next) onDismiss(); }}>
    <DialogContent {...props} title={title} header={false} data-jav-editor-dialog="" aria-modal="true"
      className={`jav-editor-dialog ${className ?? ""}`} aria-hidden={open ? undefined : true} inert={!open}
      style={{ display: "flex", flexDirection: "column", minWidth: 0, width: `min(${width}px, calc(100vw - 32px))`,
        maxHeight: maxHeight ? `min(${maxHeight}px, calc(100dvh - 32px))` : "calc(100dvh - 32px)", ...style }}
      onOpenAutoFocus={(event) => {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const target = initialFocus?.();
        if (!target) return;
        event.preventDefault();
        target.focus();
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.select();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        // Cambiar a otro diálogo no debe devolver el foco al disparador que queda detrás.
        const other = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')]
          .some(node => !node.contains(opener.current) && node.dataset.state !== "closed"
            && !node.closest('[aria-hidden="true"], [inert]') && node.getClientRects().length > 0);
        if (other) return;
        if (returnFocus) returnFocus();
        else if (opener.current?.isConnected) opener.current.focus();
      }}
      onEscapeKeyDown={(event) => { event.preventDefault(); event.stopImmediatePropagation(); onEscape(); }}
      onPointerDownOutside={(event) => { if (!dismissOutside) event.preventDefault(); }}
    >{children}</DialogContent>
  </Dialog>;
}
