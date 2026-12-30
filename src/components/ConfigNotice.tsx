// Bandeau affiché quand `config.json` n'a pas pu être lu tel quel au démarrage : où est la copie de
// l'ancien fichier, ou « Réessayer » s'il n'a pas pu être copié (rien n'est alors enregistré).

import { useCallback, useEffect, useState } from "react";
import { TriangleAlert, X } from "lucide-react";
import { api, type ConfigIssue } from "../api";
import { reloadConfig } from "../configStore";
import { t } from "../i18n";
import { showError } from "../toasts";

/** `onReloaded` : la configuration vient d'être relue. */
export function ConfigNotice({ onReloaded }: { onReloaded: () => void }) {
  const [issue, setIssue] = useState<ConfigIssue | null>(null);
  const [busy, setBusy] = useState(false);
  const readIssue = useCallback(() => api.configIssue().then(setIssue).catch(showError), []);
  useEffect(() => void readIssue(), [readIssue]);
  if (!issue) return null;

  const retry = async () => {
    setBusy(true);
    try {
      await reloadConfig(api.configRetry);
      onReloaded();
    } catch (e) {
      showError(e);
    }
    await readIssue();
    setBusy(false);
  };

  return (
    <div className="config-notice" role="alert">
      <TriangleAlert size={14} aria-hidden />
      <span>
        {issue.kind === "blocked"
          ? t("app.config.blocked", { detail: issue.detail })
          : t(issue.recovered ? "app.config.recovered" : "app.config.setAside", { path: issue.copy })}
      </span>
      {issue.kind === "blocked" ? (
        <button className="btn small" disabled={busy} onClick={() => void retry()}>
          {t("app.config.retry")}
        </button>
      ) : (
        <button className="icon-btn bare" title={t("common.close")} aria-label={t("common.close")} onClick={() => setIssue(null)}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
