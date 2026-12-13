import { ask } from "@tauri-apps/plugin-dialog";
import { t } from "./i18n";

/** Demande de confirmation avec l'icône d'avertissement ; vrai si l'utilisateur accepte. */
export function confirmWarning(message: string, title: string, okLabel: string, cancelLabel = t("common.cancel")): Promise<boolean> {
  return ask(message, { title, kind: "warning", okLabel, cancelLabel });
}
