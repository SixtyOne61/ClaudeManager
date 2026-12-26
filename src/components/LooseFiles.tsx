// Encart « Hors changelist » (p4), commun aux fenêtres de review et de Changements : fichiers modifiés
// mais ouverts dans aucune changelist (`reconcile -n`, parfois lent), et de quoi les y ajouter.

import { useCallback, useEffect, useState } from "react";
import { FileX, Loader2 } from "lucide-react";
import { api, errorMessage, type VcsLooseFile } from "../api";
import { t } from "../i18n";
import { StatusIcon } from "./DiffView";

/** `add` : ajoute ces fichiers (chemins locaux) à la changelist de la fenêtre. */
export function LooseFiles({ cwd, add, onAdded }: { cwd: string; add: (files: string[]) => Promise<void>; onAdded: () => void }) {
  const [loose, setLoose] = useState<VcsLooseFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoose(null);
    setError(null);
    api.vcsOutOfChangelist(cwd).then(setLoose, (e) => setError(errorMessage(e)));
  }, [cwd]);
  useEffect(load, [load]);
  const addAll = async (files: VcsLooseFile[]) => {
    setBusy(true);
    setError(null);
    try {
      await add(files.map((f) => f.localPath));
      onAdded();
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="review-loose">
      <div className="review-files-title">
        {t("diff.loose")}
        {loose && loose.length > 1 && (
          <button className="link-btn" disabled={busy} onClick={() => addAll(loose)}>
            {t("diff.looseAddAll")}
          </button>
        )}
      </div>
      {error && <div className="review-loose-error">{error}</div>}
      {!loose && !error && (
        <div className="review-loose-wait">
          <Loader2 size={12} className="spin" /> {t("diff.looseSearching")}
        </div>
      )}
      {loose?.length === 0 && <div className="review-loose-wait">{t("diff.looseNone")}</div>}
      {loose?.map((f) => (
        <div key={f.localPath} className="review-file-item loose" title={f.localPath}>
          {f.status === "deleted" ? <FileX size={13} /> : <StatusIcon status={f.status} />}
          <span className="review-file-name">{f.path}</span>
          <button className="link-btn" disabled={busy} onClick={() => addAll([f])}>
            {t("diff.looseAdd")}
          </button>
        </div>
      ))}
    </div>
  );
}
