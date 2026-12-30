// Fonctions d'`App` reçues par les actions.

import type { ProjectInfo, SessionInfo, WorktreeInfo } from "../api";
import type { SessionRights } from "../pty";

/** Conversation et projet affiché qui la contient (null : archivée ou disparue). */
export type FindSession = (id: string) => { s: SessionInfo; p: ProjectInfo } | null;

/** Options d'une nouvelle conversation (voir `startNewConversation` dans App.tsx). */
interface StartOptions {
  title?: string;
  inWorktree?: WorktreeInfo | null;
  copyOf?: SessionInfo;
  name?: string;
  background?: boolean;
  ticket?: string;
  hubId?: string;
  rights?: SessionRights;
}

export type StartConversation = (projectKey: string, path: string | null, sectionId: string | null, worktree?: string, opts?: StartOptions) => string | null;
