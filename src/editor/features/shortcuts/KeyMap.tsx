import { memo, type KeyboardEvent } from "react";
import { formatShortcut } from "../../ui/tooltipModel.ts";
import css from "./Shortcuts.module.css";

const rows = [
  [..."QWERTYUIOP"],
  [..."ASDFGHJKLÑ"],
  ["Shift", ..."ZXCVBNM", "Backspace"],
  ["Escape", "Alt", "Meta", "Space", "Meta", "Alt"],
];

type Press = (key: string) => void;
const KeyCap = memo(function KeyCap({ code, mac, action, press }: {
  code: string; mac: boolean; action?: string; press: Press;
}) {
  const cap = formatShortcut(code, mac);
  return <button type="button" data-key={code} data-lit={action !== undefined} tabIndex={code === "Q" ? 0 : -1}
    aria-label={action ? `${cap} · ${action}` : cap} onClick={() => press(cap)}>
    <span>{cap}</span>{action && <small>{action}</small>}
  </button>;
});

// Un solo paso de Tab. Las flechas recorren las teclas sin actualizar el estado de React.
function move(event: KeyboardEvent<HTMLDivElement>) {
  const key = event.target;
  if (!(key instanceof HTMLButtonElement)) return;
  const row = key.parentElement!;
  let next: Element | null | undefined;
  if (event.key === "ArrowLeft") next = key.previousElementSibling;
  else if (event.key === "ArrowRight") next = key.nextElementSibling;
  else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    const sibling = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
    next = sibling?.children.item([...row.children].indexOf(key)) ?? sibling?.lastElementChild;
  } else return;
  event.preventDefault();
  if (next instanceof HTMLButtonElement) next.focus();
}

export function KeyMap({ keys, mac, press, hint, dim }: {
  keys: Map<string, string>; mac: boolean; press: Press; hint: string; dim: boolean;
}) {
  return <div className={css.panel} data-dim={dim}>
    <div className={css.keyboard} role="group" aria-label="Teclado de atajos" onKeyDown={move}>
      {rows.map(row => <div key={row[0]}>
        {row.map((key, index) => {
          // En la vista de máscaras se necesita Control además de ⌘. Se conserva el segundo ⌥.
          const code = mac && key === "Alt" && index === 1 && keys.has("Control") ? "Control" : key;
          return <KeyCap key={index} code={code} mac={mac} press={press} action={keys.get(code)} />;
        })}
      </div>)}
    </div>
    <p className={css.hint} title={hint}>{hint}</p>
  </div>;
}
