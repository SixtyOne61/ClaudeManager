// « Changements » dans le menu contextuel d'une conversation ou d'un onglet, absent sans git ni Perforce.

import { FileDiff } from "lucide-react";
import { useHasChanges } from "../changes";
import { t } from "../i18n";

export function ChangesMenuItem({ cwd, onOpen }: { cwd: string | null | undefined; onOpen: () => void }) {
  if (!useHasChanges(cwd)) return null;
  return (
    <button className="menu-item" role="menuitem" onClick={onOpen}>
      <FileDiff size={13} /> {t("changes.menu")}
    </button>
  );
}
