import { Component, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { renderFailure } from "../lib/renderFailure.ts";

interface Props {
  /** Con artículo y en minúscula: «el panel derecho». */
  part: string;
  /** Al cambiar, se vuelve a intentar pintar (otra pestaña, otra versión de la capa). */
  resetKey?: unknown;
  /** Sustituye al aviso; `null` lo oculta (capas decorativas). */
  fallback?: ReactNode;
  className?: string;
  /** Diálogos: sin hueco donde pintar el aviso, el fallo sale por el aviso general del editor. */
  toast?: boolean;
  /** Tras el fallo: cierra el estado que abrió la zona, para que el siguiente intento empiece limpio. */
  onError?: () => void;
  /** Salida de una zona a pantalla completa. */
  exit?: { label: string; run: () => void };
  children: ReactNode;
}

/**
 * Contiene un fallo de render o de carga diferida en su zona. Sin esto React desmonta el árbol entero y el editor
 * se queda en negro. `lazy` recuerda el rechazo, así que ante un trozo ausente solo sirve recargar.
 */
export class ErrorBoundary extends Component<Props, { error: unknown; failed: boolean }> {
  override state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError?.();
    if (!this.props.toast) return;
    const { title, hint } = renderFailure(error, this.props.part);
    window.dispatchEvent(new CustomEvent("jav:error", { detail: `${title}. ${hint}` }));
  }

  override componentDidUpdate(prev: Props) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ error: null, failed: false });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.toast) return null;
    if (this.props.fallback !== undefined) return this.props.fallback;
    const { stale, title, hint } = renderFailure(this.state.error, this.props.part);
    return (
      <div role="alert" data-jav-chrome="" className={`flex flex-col items-center justify-center gap-2 p-6 text-center text-fg ${this.props.className ?? "min-h-40 flex-1"}`}>
        <p className="text-[13px] font-semibold">{title}</p>
        <p className="max-w-[34ch] text-[12px] text-pretty text-muted">{hint}</p>
        <div className="mt-2 flex gap-2">
          {this.props.exit && (
            <button type="button" onClick={this.props.exit.run} className="h-8 rounded-md bg-field px-3 text-[12px] text-fg hover:bg-panel-hi">
              {this.props.exit.label}
            </button>
          )}
          {!stale && (
            <button type="button" onClick={() => this.setState({ error: null, failed: false })} className="h-8 rounded-md bg-field px-3 text-[12px] text-fg hover:bg-panel-hi">
              Reintentar
            </button>
          )}
          <button type="button" onClick={() => location.reload()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-field px-3 text-[12px] text-fg hover:bg-panel-hi">
            <RotateCcw size={13} aria-hidden />
            Recargar
          </button>
        </div>
      </div>
    );
  }
}
