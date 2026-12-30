// Archiver, restaurer et mettre à la Corbeille : conversations, projets et hubs (actions créées à
// chaque rendu par `App`).

import type { Dispatch } from "react";
import { api, ERR_ACTIVE, errorMessage, isUiError, type ArchiveEntry, type Config, type Hub, type ProjectInfo, type SessionInfo } from "../api";
import type { OpenTerminal } from "../components/TerminalTabs";
import { setConfig } from "../configStore";
import { confirmWarning } from "../confirm";
import { projectName } from "../format";
import { t, type MessageKey } from "../i18n";
import { invalidateScans } from "../scanStore";
import { showError, toast } from "../toasts";
import type { ViewAction } from "../view";
import type { FindSession } from "./types";

/** Liste à puces des titres (8 au plus), pour les confirmations. */
const titleList = (l: SessionInfo[]) =>
  l.slice(0, 8).map((s) => `• ${s.title}`).join("\n") + (l.length > 8 ? "\n" + t("app.andMore", { count: l.length - 8 }) : "");

/** Les 5 premières lignes, puis « … et N autre(s) ». */
export const shortList = (l: string[]) => l.slice(0, 5).join("\n") + (l.length > 5 ? "\n" + t("app.andMore", { count: l.length - 5 }) : "");

/** Textes de l'archivage d'un projet ou d'un hub (voir `archiveGroup`). */
type GroupTexts = Record<"closeTabsFirst" | "archiveConfirm" | "archiveTitle" | "notArchived" | "archived", MessageKey>;
const PROJECT_TEXTS: GroupTexts = {
  closeTabsFirst: "app.project.closeTabsFirst",
  archiveConfirm: "app.project.archiveConfirm",
  archiveTitle: "app.project.archiveTitle",
  notArchived: "app.project.notArchived",
  archived: "app.project.archived",
};
const HUB_TEXTS: GroupTexts = {
  closeTabsFirst: "app.hub.closeTabsFirst",
  archiveConfirm: "app.hub.archiveConfirm",
  archiveTitle: "app.hub.archiveTitle",
  notArchived: "app.hub.notArchived",
  archived: "app.hub.archived",
};
type RestoreResult = Awaited<ReturnType<typeof api.restoreProject>>;

interface Context {
  config: Config;
  terminals: OpenTerminal[];
  findSession: FindSession;
  refresh: () => Promise<void>;
  dispatch: Dispatch<ViewAction>;
}

export function archiveActions({ config, terminals, findSession, refresh, dispatch }: Context) {
  /**
   * Exécute une action sur une session ; si le backend signale une session peut-être
   * encore ouverte, demande confirmation puis recommence en forçant.
   */
  const withActiveCheck = async (run: (force: boolean) => Promise<unknown>) => {
    try {
      await run(false);
      return true;
    } catch (e) {
      const msg = errorMessage(e);
      if (!isUiError(e, ERR_ACTIVE)) throw e;
      const ok = await confirmWarning(t("app.maybeActive.confirm", { message: msg }), t("app.maybeActive.title"), t("app.maybeActive.continue"));
      if (!ok) return false;
      await run(true);
      return true;
    }
  };

  const archiveSession = async (s: SessionInfo) => {
    try {
      const done = await withActiveCheck(async (force) => setConfig(await api.archiveSession(s.projectKey, s.id, force)));
      if (done) toast(t("app.conversation.archived", { title: s.title }));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  const trashSession = async (s: SessionInfo) => {
    const ok = await confirmWarning(t("app.conversation.trashConfirm", { title: s.title }), t("app.conversation.trashTitle"), t("app.moveToTrash"));
    if (!ok) return;
    try {
      const done = await withActiveCheck((force) => api.trashSession(s.projectKey, s.id, force));
      if (done) toast(t("app.conversation.trashed"));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  /**
   * Archive ou met à la Corbeille plusieurs conversations (sélection multiple d'un projet) :
   * une seule confirmation, un seul avertissement pour celles modifiées il y a moins de
   * 2 minutes (toutes continuées ou toutes ignorées), un seul message pour les échecs et
   * un seul rafraîchissement à la fin. `confirmed` : la confirmation a déjà été demandée
   * (archivage d'un projet). Renvoie `null` si l'utilisateur a annulé, sinon les
   * conversations traitées et le nombre de celles qui ne l'ont pas été (ignorées ou en échec).
   */
  const bulkSessionAction = async (
    list: SessionInfo[],
    kind: "archive" | "trash",
    confirmed = false,
  ): Promise<{ done: SessionInfo[]; remaining: number } | null> => {
    if (list.length === 0) return null;
    const trash = kind === "trash";
    const ok =
      confirmed ||
      (await confirmWarning(t(trash ? "app.bulk.trashConfirm" : "app.bulk.archiveConfirm", { count: list.length, titles: titleList(list) }), trash ? t("app.bulk.trashTitle") : t("app.bulk.archiveTitle"), trash ? t("app.moveToTrash") : t("common.archive")));
    if (!ok) return null;

    const run = async (s: SessionInfo, force: boolean) => {
      if (trash) await api.trashSession(s.projectKey, s.id, force);
      else setConfig(await api.archiveSession(s.projectKey, s.id, force));
    };
    const doneList: SessionInfo[] = [];
    const active: SessionInfo[] = [];
    const failed: string[] = [];
    const attempt = async (s: SessionInfo, force: boolean) => {
      try {
        await run(s, force);
        doneList.push(s);
      } catch (e) {
        const msg = errorMessage(e);
        if (!force && isUiError(e, ERR_ACTIVE)) active.push(s);
        else failed.push(t("app.bulk.failedItem", { title: s.title, message: msg }));
      }
    };
    for (const s of list) await attempt(s, false);

    let skipped = 0;
    if (active.length > 0) {
      const go = await confirmWarning(t("app.bulk.activeConfirm", { count: active.length, titles: titleList(active) }), t("app.bulk.activeTitle"), trash ? t("app.bulk.trashToo") : t("app.bulk.archiveToo"), t("app.bulk.ignore"));
      if (go) for (const s of active) await attempt(s, true);
      else skipped = active.length;
    }

    const done = doneList.length;
    if (done > 0) {
      toast(t(trash ? "app.bulk.trashed" : "app.bulk.archived", { count: done, skipped }));
    } else if (skipped) {
      toast(t(trash ? "app.bulk.noneTrashed" : "app.bulk.noneArchived", { skipped }));
    }
    if (failed.length > 0) {
      toast(t("app.bulk.failed", { count: failed.length, list: shortList(failed) }), true);
    }
    await refresh();
    return { done: doneList, remaining: skipped + failed.length };
  };

  /**
   * Archive un projet ou un hub : ses conversations partent dans les archives (une à une, avec
   * la confirmation habituelle), puis `mark` le masque de la barre latérale. S'il reste une
   * conversation (ignorée ou en échec), il n'est pas archivé. Renvoie `true` s'il l'est.
   */
  const archiveGroup = async (
    name: string,
    all: SessionInfo[],
    texts: GroupTexts,
    mark: (ids: string[]) => Promise<Config>,
  ) => {
    if (terminals.some((t) => all.some((s) => s.id === t.sessionId))) {
      toast(t(texts.closeTabsFirst, { name }), true);
      return false;
    }
    const sessions = all.filter((s) => !s.provisional);
    const n = sessions.length;
    const ok = await confirmWarning(t(texts.archiveConfirm, { name, count: n }), t(texts.archiveTitle), t(texts.archiveTitle));
    if (!ok) return false;
    let ids: string[] = [];
    if (n > 0) {
      const r = await bulkSessionAction(sessions, "archive", true);
      if (!r) return false;
      if (r.remaining > 0) {
        toast(t(texts.notArchived, { name, count: r.remaining }), true);
        return false;
      }
      ids = r.done.map((s) => s.id);
    }
    try {
      const archived = await mark(ids);
      // Un scan lu avant l'archivage montrerait encore ses conversations et le désarchiverait.
      invalidateScans();
      setConfig(archived);
      toast(t(texts.archived, { name }));
      return true;
    } catch (e) {
      showError(e);
      return false;
    }
  };

  /** Restaure un projet ou un hub archivé, en signalant les conversations restées archivées. */
  const restoreGroup = async (name: string, restoredText: MessageKey, run: () => Promise<RestoreResult>) => {
    try {
      const r = await run();
      setConfig(r.config);
      toast(t(restoredText, { name, count: r.restored }));
      if (r.errors.length > 0) toast(t("app.restore.errors", { count: r.errors.length, list: shortList(r.errors.map(errorMessage)) }), true);
    } catch (e) {
      showError(e);
    }
    await refresh();
  };

  /** Archive un projet (worktrees compris) ; il garde sa catégorie, sa couleur et ses sections. */
  const archiveProject = async (p: ProjectInfo) => {
    if (await archiveGroup(projectName(p, config), p.sessions, PROJECT_TEXTS, (ids) => api.markProjectArchived(p.key, ids))) {
      dispatch({ type: "deselectProject", key: p.key });
    }
  };

  const restoreProject = (key: string, name: string) => restoreGroup(name, "app.project.restored", () => api.restoreProject(key));

  const restoreArchive = async (a: ArchiveEntry) => {
    try {
      setConfig(await api.restoreArchive(a.sessionId));
      toast(t("app.conversation.restored", { title: a.title }));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  const trashArchive = async (a: ArchiveEntry) => {
    const ok = await confirmWarning(t("app.archive.trashConfirm", { title: a.title }), t("app.archive.trashTitle"), t("app.moveToTrash"));
    if (!ok) return;
    try {
      setConfig(await api.trashArchive(a.sessionId));
      toast(t("app.archive.trashed"));
    } catch (e) {
      showError(e);
    }
  };

  /**
   * Archive un hub (voir `archiveGroup`). Les membres déjà archivés seuls restent dans les
   * archives à la restauration du hub.
   */
  const archiveHub = async (hub: Hub) => {
    const sessions = hub.members.flatMap((m) => {
      const found = findSession(m.conversationId);
      return found ? [found.s] : [];
    });
    await archiveGroup(hub.name, sessions, HUB_TEXTS, (ids) => api.hubMarkArchived(hub.id, ids));
  };

  const restoreHub = (hub: Hub) => restoreGroup(hub.name, "app.hub.restored", () => api.hubRestore(hub.id));

  return { archiveSession, trashSession, bulkSessionAction, archiveProject, restoreProject, archiveHub, restoreHub, restoreArchive, trashArchive };
}
