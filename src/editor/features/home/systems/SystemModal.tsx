import { useLayoutEffect, useRef, type ReactNode } from "react";
import css from "./Modal.module.css";

export function SystemModal({ kind, close, busy, children, drop }: {
  kind: "drawer" | "import" | "help"; close: () => void; busy?: boolean; children: ReactNode; drop?: (files: File[]) => void;
}) {
  const root = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = root.current!;
    const opener = document.activeElement;
    modal.showModal();
    modal.querySelector<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll:true });
    return () => {
      modal.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('[data-jav-home] input[type="text"],[data-jav-home] input:not([type])')?.focus();
    };
  }, []);
  return <dialog ref={root} className={css.modal} aria-labelledby="system-title" data-system-dialog={kind}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    onDrop={event => { event.preventDefault(); event.stopPropagation(); if (!busy && event.dataTransfer.files.length) drop?.([...event.dataTransfer.files]); }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }}>{children}</dialog>;
}
