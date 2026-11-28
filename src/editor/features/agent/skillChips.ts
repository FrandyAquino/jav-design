import { create } from 'zustand';

/** Skill por bandeja: sobrevive al compositor y a los recibos tardíos. */
export const useSkillChips = create<Record<string, string>>(() => ({}));
export function setSkillChip(tray: string, name: string | null) {
  useSkillChips.setState(state => {
    const { [tray]: _, ...rest } = state;
    return name ? { ...rest, [tray]: name } : rest;
  }, true);
}
