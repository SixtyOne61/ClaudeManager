// Case « Lu » d'un fichier, commune à la fenêtre de review et à celle des Changements. Chacune a ses
// propres marques, enregistrées par src-tauri/src/changes_read.rs.
//
// - useReadMarks(…)   état de chaque fichier, et de quoi le cocher
// - <ReadCheckbox>    case de l'en-tête d'un fichier, précédée de « Modifié depuis ta lecture »
// - <ReadTag>         même état, dans la liste des fichiers
// - <ReadCount>       « 3 lus sur 8 »

import { useState } from "react";
import { Check } from "lucide-react";
import type { VcsFileDiff } from "../api";
import { readState, type ReadState } from "../changes";
import { t } from "../i18n";
import { createReadChoices, type ReadChoices } from "../readChoices";
import { keepInView } from "./DiffView";

interface ReadMarksOptions<F> {
  /** Chemin sous lequel la marque est enregistrée. */
  keyOf: (f: F) => string;
  save: (key: string, fingerprint: string | null) => Promise<void>;
  /** Case cochée ou décochée. */
  onSet: (key: string) => void;
  onError: (e: unknown) => void;
}

export function useReadMarks<F extends VcsFileDiff>({ keyOf, save, onSet, onError }: ReadMarksOptions<F>) {
  // Ils l'emportent sur les fichiers affichés, lus avant ou pendant l'enregistrement.
  const [choices, setChoices] = useState<ReadChoices>(new Map());
  const [choose] = useState(() => createReadChoices(setChoices));
  return {
    stateOf: (f: F): ReadState => readState(f, choices.get(keyOf(f))),
    setRead: (f: F, read: boolean) => {
      const key = keyOf(f);
      const choice = read ? f.fingerprint : null;
      onSet(key);
      void choose(key, choice, () => save(key, choice), onError);
    },
  };
}

export function ReadCheckbox({ state, onChange }: { state: ReadState; onChange: (read: boolean) => void }) {
  return (
    <>
      {state === "stale" && <span className="review-tag changes-stale">{t("diff.stale")}</span>}
      <label className="checkbox changes-read" title={t("diff.readTitle")}>
        <input
          type="checkbox"
          checked={state === "read"}
          onChange={(e) => {
            keepInView(e.target);
            onChange(e.target.checked);
          }}
        />
        {t("diff.read")}
      </label>
    </>
  );
}

export function ReadTag({ state }: { state: ReadState }) {
  if (state === "read") return <Check size={12} className="changes-read-mark" aria-label={t("diff.readMark")} />;
  return state === "stale" && <span className="review-tag" title={t("diff.stale")}>{t("diff.staleShort")}</span>;
}

export function ReadCount({ states }: { states: ReadState[] }) {
  return <span className="review-tag">{t("diff.readCount", { count: states.filter((s) => s === "read").length, total: states.length })}</span>;
}
