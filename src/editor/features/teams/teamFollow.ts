import { materialize } from '../../lib/canvasMount.ts';
import { useEditor, type EditorState } from '../../state/store.ts';
import { stopTeamFollow, useTeams } from '../../state/teams.ts';
import { activeTeam, teamLocation } from './teamModel.ts';

type SetCamera = EditorState['setCamera'];

/** Un seguimiento explícito vive hasta la primera intervención, incluso entre tareas. */
export function trackTeamFollow(cancel: () => void, move: (ids: string[], write: SetCamera, measured: (ok: boolean) => void) => void) {
  let key = '';
  let mounting: AbortController | undefined;
  const reset = () => {
    key = '';
    mounting?.abort();
    mounting = undefined;
    cancel();
  };
  let writing: EditorState['camera'] | undefined;
  function update() {
    const { following, teams, presence } = useTeams.getState();
    if (!following) return;
    const { doc, docId, pageId, connected } = useEditor.getState();
    const team = teams[following.teamId];
    if (!connected || !doc || !team || !activeTeam(team) || team.generation !== following.generation ||
        team.target.docId !== docId || team.target.pageId !== pageId ||
        !team.participants.some(p => p.id === following.participantId)) return stopTeamFollow();
    const member = presence.find(p => p.teamId === team.id && p.participantId === following.participantId);
    if (!member) { if (key) reset(); return; }
    const location = teamLocation(member, doc, pageId, true);
    if (!location) return stopTeamFollow();
    const next = JSON.stringify([member.taskId, member.commit?.revision, location.ids]);
    if (next === key) return;
    reset();
    key = next;
    const controller = new AbortController();
    mounting = controller;
    // La lectura real puede estar en otra raíz. Fijar la asignación hasta obtener su caja.
    void materialize({ ids: location.ids }, controller.signal).then(release => {
      if (controller.signal.aborted) { release(); return; }
      move(location.ids, camera => {
        if (controller.signal.aborted || useTeams.getState().following !== following || key !== next) return;
        writing = camera;
        try { useEditor.getState().setCamera(camera); }
        finally { writing = undefined; }
      }, ok => {
        release();
        if (!ok && mounting === controller) reset();
      });
    }).catch(() => {
      if (mounting === controller) reset();
    });
  }
  const unsubscribeTeams = useTeams.subscribe((s, prev) => {
    if (s.following !== prev.following) {
      reset();
    }
    if (s.following !== prev.following || s.presence !== prev.presence || s.teams !== prev.teams) update();
  });
  const unsubscribeEditor = useEditor.subscribe((s, prev) => {
    if (!useTeams.getState().following) return;
    if (!s.connected || s.docId !== prev.docId || s.pageId !== prev.pageId || s.follow !== prev.follow ||
        (s.camera !== prev.camera && s.camera !== writing)) return stopTeamFollow();
    if (s.doc !== prev.doc) update();
  });
  update();
  return () => {
    unsubscribeTeams();
    unsubscribeEditor();
    stopTeamFollow();
    reset();
  };
}
