import { create } from 'zustand';
import type { TeamPresence, TeamState } from '../../core/agents/team.ts';

export const useTeams = create<{
  teams: Record<string, TeamState>; presence: TeamPresence[]; pending: boolean;
  objective: string; correction: string; error: string; notice: string;
}>(() => ({ teams: {}, presence: [], pending: false, objective: '', correction: '', error: '', notice: '' }));

export function receiveTeam(state: TeamState, presence?: TeamPresence[]) {
  useTeams.setState(s => {
    const previous = s.teams[state.id];
    if (previous && (previous.generation > state.generation || (previous.generation === state.generation && previous.updatedAt > state.updatedAt))) return s;
    return { teams: { ...s.teams, [state.id]: state }, ...(presence ? { presence: [...s.presence.filter(p => p.teamId !== state.id), ...presence] } : {}) };
  });
}

export function removeTeam(id: string) {
  useTeams.setState(state => {
    const teams = { ...state.teams };
    delete teams[id];
    return { teams, presence: state.presence.filter(p => p.teamId !== id) };
  });
}
