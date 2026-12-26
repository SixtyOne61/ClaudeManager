// Fenêtre Changements (.scratch/changements/spec.md, « Fenêtre ») : ce qu'une conversation a
// modifié, en entier ou pendant un tour. Même affichage que la review (DiffView.tsx), sans
// reviewer ni Approuver. Le diff se rafraîchit à la fin de chaque tour.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDiff as FileDiffIcon, Loader2 } from "lucide-react";
import { api, errorMessage, type ChangedFile, type Changes, type ChangesTurn } from "../api";
import { isAgentBusy, useActivities } from "../activity";
import { byOrigin, turnLabel, type ChangesTarget } from "../changes";
import { parseUnified } from "../diff";
import { t } from "../i18n";
import { applyLanguage } from "../i18n/translate";
import { DiffFiles, DiffToolbar, FileDiff, useDiffOptions, useExternalDiff, useTurnEnd } from "./DiffView";

export function ChangesWindow({ target }: { target: ChangesTarget }) {
  // Langue de l'interface, comme la fenêtre principale.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api
      .getConfig()
      .then((c) => applyLanguage(c.language))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    document.title = t("changes.windowTitle", { title: target.title });
  }, [ready, target.title]);
  return ready ? <ChangesScreen target={target} /> : null;
}

function ChangesScreen({ target: { sessionId, cwd, title } }: { target: ChangesTarget }) {
  const options = useDiffOptions();
  const { ignoreWs, fullFiles, mode } = options;
  /** Tour affiché ; null : toute la conversation. */
  const [turn, setTurn] = useState<number | null>(null);
  const [turns, setTurns] = useState<ChangesTurn[]>([]);
  const [changes, setChanges] = useState<Changes | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Échec de l'outil externe, effacé d'un clic. */
  const [openError, setOpenError] = useState<string | null>(null);
  const activity = useActivities().get(sessionId);
  const busy = isAgentBusy(activity);

  // Seule la dernière lecture demandée s'applique.
  const filesGen = useRef(0);
  const loadFiles = useCallback(() => {
    const gen = ++filesGen.current;
    const latest = () => gen === filesGen.current;
    setLoading(true);
    api
      .changesFiles(sessionId, cwd, turn, ignoreWs, fullFiles)
      .then((c) => {
        if (!latest()) return;
        setChanges(c);
        setError(null);
      })
      .catch((e) => latest() && setError(errorMessage(e)))
      .finally(() => latest() && setLoading(false));
  }, [sessionId, cwd, turn, ignoreWs, fullFiles]);
  useEffect(loadFiles, [loadFiles]);

  const turnsGen = useRef(0);
  const loadTurns = useCallback(() => {
    const gen = ++turnsGen.current;
    api.changesTurns(sessionId).then(
      (list) => gen === turnsGen.current && setTurns(list),
      (e) => gen === turnsGen.current && setError(errorMessage(e)),
    );
  }, [sessionId]);
  // Un tour commence ou finit : la liste change.
  useEffect(loadTurns, [loadTurns, busy]);
  useEffect(
    () => () => {
      filesGen.current++;
      turnsGen.current++;
    },
    [],
  );

  const reload = () => {
    loadFiles();
    loadTurns();
  };
  useTurnEnd(sessionId, reload);

  const chooseTurn = (next: number | null) => {
    setTurn(next);
    // Les fichiers d'une autre étendue ne restent pas sous le nouveau choix.
    setChanges(null);
    setError(null);
    setOpenError(null);
  };

  const external = useExternalDiff((path) => api.changesOpenExternalDiff(sessionId, cwd, turn, path), (e) => setOpenError(errorMessage(e)));

  const groups = useMemo(() => {
    if (!changes) return null;
    const { tools, uncertain } = byOrigin(changes.files);
    const list = [{ key: "tools", files: tools }];
    if (uncertain.length === 0) return list;
    return [...list, { key: "uncertain", title: t("changes.uncertain", { count: uncertain.length }), help: t("changes.uncertainHelp"), files: uncertain }];
  }, [changes]);
  const lastId = turns[turns.length - 1]?.id;

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title changes-title" title={title}>
          {t("changes.heading", { title })}
        </strong>
        <select
          className="select changes-scope"
          value={turn ?? ""}
          onChange={(e) => chooseTurn(e.target.value ? Number(e.target.value) : null)}
          aria-label={t("changes.scope")}
          title={t("changes.scope")}
        >
          <option value="">{t("changes.scopeAll")}</option>
          {/* Le plus récent d'abord. */}
          {[...turns].reverse().map((x) => (
            <option key={x.id} value={x.id}>
              {turnLabel(x, busy && x.id === lastId)}
            </option>
          ))}
        </select>
        <span className="review-header-spacer" />
        <DiffToolbar options={options} loading={loading} onReload={reload} />
      </header>
      <DiffFiles
        groups={groups}
        options={options}
        loading={loading}
        external={external}
        error={openError ?? error}
        onDismissError={() => setOpenError(null)}
        empty={t(changes?.root == null ? "changes.noTurn" : turn === null ? "changes.emptyAll" : "changes.emptyTurn")}
        before={
          <>
            {!changes && loading && (
              <div className="review-empty changes-loading">
                <Loader2 size={14} className="spin" /> {t("changes.loading")}
              </div>
            )}
            {changes?.gone.map((path) => (
              <div key={path} className="banner warn review-error changes-gone">
                {t("changes.gone", { path })}
              </div>
            ))}
          </>
        }
        body={(f) => <FileBody file={f} mode={mode} />}
      />
    </div>
  );
}

function FileBody({ file, mode }: { file: ChangedFile; mode: "unified" | "split" }) {
  const shown = file.view ?? file.diff;
  const rows = useMemo(() => parseUnified(shown), [shown]);
  return <FileDiff file={file} rows={rows} mode={mode} binaryHelp={t(file.externalDiff ? "changes.binaryExternalHelp" : "changes.binaryHelp")} />;
}
