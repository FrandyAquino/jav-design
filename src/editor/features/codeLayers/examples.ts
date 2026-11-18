export const REACT_EXAMPLE = `import { useState } from "react";

export default function Counter({ title = "Mi componente" }) {
  const [count, setCount] = useState(0);
  return <main style={{ height: "100vh", display: "grid", placeContent: "center", gap: 16, background: "#f4f1ea", color: "#172c38", fontFamily: "system-ui", textAlign: "center" }}>
    <h1>{title}</h1>
    <button onClick={() => setCount(count + 1)} style={{ padding: "16px 24px", fontSize: 24, borderRadius: 12, cursor: "pointer" }}>
      Clics: {count}
    </button>
  </main>;
}`;

export const GENERATOR_EXAMPLE = `export default function Bars({ width, height, count = 8 }) {
  const n = Math.max(1, Math.min(32, Math.round(count)));
  const step = width / n;
  return Array.from({ length: n }, (_, i) => {
    const h = Math.round((height - 32) * (i + 1) / n);
    return { type: "rect", name: "Barra " + (i + 1), x: i * step + 4, y: height - h, width: Math.max(1, step - 8), height: Math.max(1, h), fill: "#7c3aed", radius: 6 };
  });
}`;
