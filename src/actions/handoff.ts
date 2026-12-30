// Déroulé du hand off (créé à chaque rendu par `App`) ; ses étapes sont dans src/handoff.ts.

import type { Dispatch } from "react";
import { api, errorMessage, type Config } from "../api";
import { getActivity } from "../activity";
import { setConfig } from "../configStore";
import { endHandoff, handoffBlocker, handoffPrompt, isHandoffRunning, requestSummary, sendWhenReady } from "../handoff";
import { t } from "../i18n";
import { isQueueConversation } from "../modules/chantier/queueStore";
import { killTerminal } from "../pty";
import { showError, toast } from "../toasts";
import type { ViewAction } from "../view";
import type { OpenTerminal } from "../components/TerminalTabs";
import type { FindSession, StartConversation } from "./types";

interface Context {
  config: Config;
  terminals: OpenTerminal[];
  findSession: FindSession;
  startNewConversation: StartConversation;
  /** Moment où l'app a fermé son propre terminal pour une conversation. */
  releasedAt: Map<string, number>;
  dropTab: (sessionId: string) => void;
  refresh: () => Promise<void>;
  dispatch: Dispatch<ViewAction>;
}

export function handoffAction({ config, terminals, findSession, startNewConversation, releasedAt, dropTab, refresh, dispatch }: Context) {
  /**
   * Hand off de la conversation (clic sur le bouton) : résumé de passation demandé à la
   * parente, suite créée dans le même dossier avec ce résumé pour premier message, puis la
   * suite prend la section et la couleur de la parente, qui est archivée. Annulé ou réponse
   * vide : rien n'est créé ni archivé. Réglage « Relire le résumé » : la suite attend la
   * validation, sauf pour une conversation de la file du Chantier, qui avance sans surveillance.
   */
  return async (sessionId: string) => {
    const found = findSession(sessionId);
    if (!found || isHandoffRunning(sessionId)) return;
    const blocked = handoffBlocker(sessionId, getActivity(sessionId), null);
    if (blocked) {
      toast(blocked, true);
      return;
    }
    const { s: parent, p } = found;
    const cwd = terminals.find((t) => t.sessionId === sessionId)?.cwd ?? parent.cwd ?? p.path;
    if (!cwd) return;
    // Relevé aussi au clic : la fin du tour du résumé peut sortir le ticket de la file.
    const inQueue = isQueueConversation(sessionId);
    const needsReview = () => config.handoffReview && !inQueue && !isQueueConversation(sessionId);
    const r = await requestSummary(sessionId, cwd, handoffPrompt(config), parent.title, needsReview);
    if (r.kind === "cancelled") {
      toast(t("app.handoff.cancelled"));
      return;
    }
    if (r.kind === "failed") {
      toast(r.message, true);
      return;
    }
    try {
      // Même dossier (même worktree le cas échéant), même projet affiché.
      const successorId = startNewConversation(p.key, cwd, null, undefined, { title: t("app.handoff.successorTitle", { title: parent.title }), inWorktree: parent.worktree });
      if (!successorId) return;
      await api.vcsInheritChangelist(sessionId, successorId).catch(() => {});
      if (!(await sendWhenReady(successorId, r.summary.firstMessage))) {
        toast(t("app.handoff.notStarted"), true);
        return;
      }
      // La parente : terminal arrêté et onglet fermé (son fichier va être déplacé), puis archivée.
      await killTerminal(sessionId).catch(() => {});
      releasedAt.set(sessionId, Date.now());
      dropTab(sessionId);
      dispatch({ type: "tabClosed", id: sessionId, next: successorId });
      const done = await api.handoffFinish(parent.projectKey, sessionId, successorId);
      setConfig(done.config);
      if (done.archiveError) toast(t("app.handoff.archiveFailed", { title: parent.title, error: errorMessage(done.archiveError) }), true);
      else toast(t("app.handoff.done", { title: parent.title }));
      refresh();
    } catch (e) {
      showError(e);
    } finally {
      endHandoff(sessionId);
    }
  };
}
