import { MAX_AXES, MAX_MODES, type ThemeAxisInput } from "../model/themes.ts";
import type { ThemeAxis, Variable, VariableValue } from "../model/types.ts";

/**
 * Ejes del kit frente a los del documento: un eje que falta se añade entero (si cabe); a uno con el
 * mismo id se le añaden al final los modos que no tiene, hasta MAX_MODES. Devuelve el parche y los
 * ejes resultantes, para encajar en ellos los valores de las variables del kit.
 */
export function mergeKitThemes(current: ThemeAxis[], kitThemes: ThemeAxis[]) {
  const themes: Record<string, ThemeAxisInput> = {};
  const axes = new Map(current.map((a) => [a.id, a]));
  const warnings: string[] = [];
  let count = current.length;
  for (const axis of kitThemes) {
    const existing = axes.get(axis.id);
    if (!existing) {
      const clash = current.find((a) => a.name.trim().toLowerCase() === axis.name.trim().toLowerCase());
      if (count >= MAX_AXES || clash) {
        warnings.push(`El eje «${axis.name}» del kit no cabe en el documento (${clash ? `ya hay un eje «${clash.name}»` : `máximo ${MAX_AXES} ejes`}): sus variables usan solo el modo «${axis.modes[0].name}»`);
        continue;
      }
      const input = { name: axis.name, modes: axis.modes.map((m) => ({ ...m })) };
      themes[axis.id] = input;
      axes.set(axis.id, { id: axis.id, ...input });
      count++;
      continue;
    }
    const modes = existing.modes.map((m) => ({ ...m }));
    const names = new Set(modes.map((m) => m.name.trim().toLowerCase()));
    let added = false;
    for (const mode of axis.modes) {
      if (modes.some((m) => m.id === mode.id)) continue;
      if (modes.length >= MAX_MODES || names.has(mode.name.trim().toLowerCase())) {
        warnings.push(`El modo «${mode.name}» del kit no cabe en el eje «${existing.name}»: se descartan sus valores`);
        continue;
      }
      modes.push({ ...mode });
      names.add(mode.name.trim().toLowerCase());
      added = true;
    }
    if (added) {
      themes[axis.id] = { name: existing.name, modes };
      axes.set(axis.id, { id: axis.id, name: existing.name, modes });
    }
  }
  return { themes, axes, warnings };
}

/**
 * Variable del kit encajada en los ejes del documento: si el primer modo del eje no es el del kit,
 * se intercambian `value` y `values`; los modos que el eje no tiene se descartan.
 */
export function fitVariable(v: Variable, kitThemes: ThemeAxis[], axes: Map<string, ThemeAxis>): Variable {
  if (v.axis === undefined) return structuredClone(v);
  const kitAxis = kitThemes.find((a) => a.id === v.axis);
  const axis = axes.get(v.axis);
  const { axis: _axis, values: _values, ...base } = structuredClone(v);
  if (!kitAxis || !axis) return base;
  const byMode = (mode: string): VariableValue => (mode === kitAxis.modes[0].id ? v.value : (v.values && Object.hasOwn(v.values, mode) ? v.values[mode] : v.value));
  const first = axis.modes[0].id;
  const values: Record<string, VariableValue> = {};
  for (const mode of axis.modes.slice(1)) {
    const own = mode.id === kitAxis.modes[0].id || (v.values !== undefined && Object.hasOwn(v.values, mode.id));
    if (own && kitAxis.modes.some((m) => m.id === mode.id)) values[mode.id] = byMode(mode.id);
  }
  return { ...base, value: byMode(first), axis: v.axis, ...(Object.keys(values).length ? { values } : {}) };
}
