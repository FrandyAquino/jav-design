import { memo } from "react";
import { paintsOf } from "../../../core/model/paints.ts";
import { webFrameOf } from "../../../core/model/webFrame.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { WEB_DEVICES } from "../../../core/web/devices.ts";

/**
 * Cara de un frame web sin la web viva: su última captura (el relleno de imagen del frame, que ya pinta NodeView) o
 * un hueco claro con la dirección. Nunca carga nada: sin red, sin iframe. Estilos en línea y colores fijos: es parte
 * de lo que se ve del documento (capturas PNG del lienzo), no del chrome del editor.
 */
export const WebFrameFace = memo(function WebFrameFace({ node }: { node: JavNode }) {
  const web = webFrameOf(node);
  if (!web || paintsOf(node.fill).some((p) => p.type === "image")) return null;
  let host = web.url;
  let path = "";
  try {
    const u = new URL(web.url);
    host = u.host;
    path = u.pathname === "/" ? "" : u.pathname;
  } catch {
    // `webFrameOf` ya la validó.
  }
  const width = typeof node.width === "number" ? node.width : WEB_DEVICES[web.device].width;
  const unit = Math.max(10, Math.min(28, width / 40));
  return (
    <div
      data-jav-web-face=""
      aria-hidden="true"
      style={{
        position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
        gap: unit * 0.6, pointerEvents: "none", color: "#52525b", fontFamily: "Inter, system-ui, sans-serif", textAlign: "center", padding: unit,
      }}
    >
      <svg width={unit * 2.4} height={unit * 2.4} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" />
      </svg>
      <div style={{ fontSize: unit * 1.1, fontWeight: 500, color: "#27272a", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {host}<span style={{ color: "#71717a" }}>{path}</span>
      </div>
      <div style={{ fontSize: unit * 0.75 }}>{WEB_DEVICES[web.device].label} · doble clic para interactuar</div>
    </div>
  );
});
