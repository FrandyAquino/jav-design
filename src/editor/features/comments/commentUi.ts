import { create } from "zustand";

export const useCommentSelection = create<{ docId: string; id: string | null }>(() => ({ docId: "", id: null }));
export function selectComment(docId: string, id: string) { useCommentSelection.setState({ docId, id }); }
