import { Boxes, Circle, Component, Diamond, Group, Hash, Image, Pentagon, Smile, Spline, Square, SquareDashed, Star, Table2, Type } from "lucide-react";
import type { JavNode } from "../../../core/model/types.ts";
import { isSetRow } from "./variantLayers.ts";

export function LayerTypeIcon({ node, size = 14 }: { node: JavNode; size?: number }) {
  if (node.reusable) return <Component size={size} className="text-component" />;
  // Spec 031 · D13: un conjunto de variantes es un frame, pero se distingue como componente.
  if (isSetRow(node)) return <Boxes size={size} className="text-component" />;
  // Spec 023 · D11: la máscara lleva su propio icono en vez del de su tipo.
  if (node.mask) return <SquareDashed size={size} />;
  switch (node.type) {
    case "table":
      return <Table2 size={size} />;
    case "frame":
      return <Hash size={size} />;
    case "group":
      return <Group size={size} />;
    case "rect":
      return <Square size={size} />;
    case "ellipse":
      return <Circle size={size} />;
    case "text":
      return <Type size={size} />;
    case "image":
      return <Image size={size} />;
    case "icon":
      return <Smile size={size} />;
    case "instance":
      return <Diamond size={size} className="text-component" />;
    case "path":
      return <Spline size={size} />;
    case "polygon":
      return <Pentagon size={size} />;
    case "star":
      return <Star size={size} />;
  }
}
