// Fermeture de l'app alors qu'un terminal tourne : le backend suspend la fermeture et demande
// confirmation ici (`on_window_event` dans src-tauri/src/pty.rs). Suivi hors des composants : après
// une erreur d'affichage (ErrorBoundary), la fenêtre doit encore pouvoir se fermer.

import { listen } from "@tauri-apps/api/event";
import { getActivities, interruptionWarning } from "./activity";
import { confirmWarning } from "./confirm";
import { flushBeforeExit } from "./drafts";
import { handoffsInReview } from "./handoff";
import { t } from "./i18n";
import { noteTabsReleased } from "./openTabs";
import { ptyApi } from "./pty";

/** Quitte, brouillons et fermeture des terminaux enregistrés. */
async function quit() {
  await flushBeforeExit();
  noteTabsReleased();
  await ptyApi.quit();
}

/** À appeler une fois, dans la fenêtre principale seulement. */
export function startCloseGuard(): void {
  void listen("pty-close-requested", async () => {
    // Comme pour un onglet : on ne demande que si quitter interromprait un agent au travail
    // ou une action en attente de permission, ou perdrait un résumé de passation en relecture.
    const busy = [...getActivities().values()].filter((a) => interruptionWarning(a)).length;
    const reviews = handoffsInReview();
    if (busy === 0 && reviews === 0) {
      await quit();
      return;
    }
    const warning = [busy > 0 && t("app.quit.busy", { count: busy }), reviews > 0 && t("app.quit.handoffReview", { count: reviews })].filter(Boolean).join("\n\n");
    const ok = await confirmWarning(warning, t("app.quit.title"), t("app.quit.ok"));
    if (ok) await quit();
  });
}
