import { create } from 'zustand';
import type { HumanPeer } from '../../core/collaboration/presence.ts';
export const useHumanPresence = create<{ self: string | null; peers: HumanPeer[] }>(() => ({ self: null, peers: [] }));
