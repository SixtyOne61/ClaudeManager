// Bandeau affiché une fois, au démarrage qui suit un plantage de l'app : ouvre le journal écrit par
// le backend (src-tauri/src/crash_log.rs).

import { useEffect, useState } from "react";
import { TriangleAlert, X } from "lucide-react";
import { api } from "../api";
import { t } from "../i18n";
import { showError } from "../toasts";

export function CrashNotice() {
  const [log, setLog] = useState<string | null>(null);
  useEffect(() => {
    // Le backend ne le donne qu'une fois : un second appel (StrictMode) ne doit pas l'effacer.
    api.crashLogTake().then((name) => name && setLog(name)).catch(showError);
  }, []);
  if (!log) return null;

  return (
    <div className="top-notice" role="status">
      <TriangleAlert size={14} aria-hidden />
      <span>{t("app.crash.notice")}</span>
      <button className="btn small" onClick={() => void api.crashLogOpen(log).catch(showError)}>
        {t("app.crash.open")}
      </button>
      <button className="icon-btn bare" title={t("common.close")} aria-label={t("common.close")} onClick={() => setLog(null)}>
        <X size={14} />
      </button>
    </div>
  );
}
