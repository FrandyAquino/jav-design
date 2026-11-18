import { useRef, type PointerEvent } from "react";

export function SketchInput({ disabled, onSource }: { disabled: boolean; onSource: (blob: Blob, name: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<number | null>(null);
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) * 720 / r.width, y: (e.clientY - r.top) * 400 / r.height };
  };
  const finish = (e: PointerEvent<HTMLCanvasElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    e.currentTarget.toBlob(blob => { if (blob) onSource(blob, "boceto.png"); }, "image/png");
  };
  return <div className="space-y-2">
    <p className="text-xs text-muted">Dibuja aquí con ratón o lápiz. También puedes adjuntar o pegar una imagen.</p>
    <canvas ref={canvas} width={720} height={400} aria-label="Dibujar boceto" className="w-full touch-none rounded-lg border border-line bg-white"
      onPointerDown={e => {
        if (disabled || pointer.current !== null || e.button !== 0) return;
        const ctx = e.currentTarget.getContext("2d"); if (!ctx) return;
        // El fondo blanco también forma parte del PNG que recibe el agente.
        ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "white"; ctx.fillRect(0, 0, 720, 400); ctx.globalCompositeOperation = "source-over";
        const p = point(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#172033";
        ctx.lineTo(p.x + 0.1, p.y); ctx.stroke(); pointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => { if (disabled || pointer.current !== e.pointerId) return; const p = point(e), ctx = e.currentTarget.getContext("2d"); ctx?.lineTo(p.x, p.y); ctx?.stroke(); }}
      onPointerUp={finish} onPointerCancel={finish} />
    <button type="button" disabled={disabled} className="text-xs underline disabled:opacity-50" onClick={() => {
      const c = canvas.current, ctx = c?.getContext("2d"); if (!c || !ctx) return;
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height);
      c.toBlob(blob => { if (blob) onSource(blob, "boceto.png"); });
    }}>Limpiar dibujo</button>
  </div>;
}
