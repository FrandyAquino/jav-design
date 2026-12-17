import { pageById } from "../../../core/model/pages.ts";
import { STAGE_ATTR, STAGE_MISSING_ATTR, STAGE_WORLD_ATTR } from "../../lib/captureStage.ts";
import { useEditor } from "../../state/store.ts";
import { NodeView } from "./NodeView.tsx";

/**
 * Escenario fuera de pantalla para `jav_screenshot` de una página que no es la visible.
 * Solo pinta mientras `screenshot()` lo pide (`useEditor().stage`); el resto del tiempo es `null`.
 * Se monta una vez en App.tsx, fuera del Canvas: `<CaptureStage />`.
 */
export function CaptureStage() {
  const stage = useEditor((s) => s.stage);
  const page = useEditor((s) => (stage && s.doc ? pageById(s.doc, stage.pageId) : undefined));
  if (!stage) return null;
  return (
    <div
      {...{ [STAGE_ATTR]: "", ...(page ? {} : { [STAGE_MISSING_ATTR]: "" }) }}
      data-page={stage.pageId}
      data-nonce={stage.nonce}
      aria-hidden="true"
      style={{ position: "fixed", left: -100000, top: 0, pointerEvents: "none", contain: "layout style" }}
    >
      <div {...{ [STAGE_WORLD_ATTR]: "" }} style={{ position: "absolute", left: 0, top: 0 }}>
        {(stage.root ? [stage.root] : page?.children)?.map((n) => <NodeView key={n.id} node={n} parentLayout="root" />)}
      </div>
    </div>
  );
}
