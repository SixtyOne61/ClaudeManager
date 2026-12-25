// Bandeau des vérifications de fin de tour (voir src/checks.ts), au-dessus de la zone de saisie :
// en cours (« Interrompre »), réussies, interrompues, ou en échec avec la fin de la sortie
// dépliable et « Envoyer les erreurs à Claude ». Une commande impossible à lancer est « à
// corriger », avec un lien vers le réglage : ce n'est pas un échec des tests.

import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight, CircleSlash, Hourglass, Loader2, Send, Settings, Square, TriangleAlert, Wrench, X } from "lucide-react";
import { api, type TurnCheckResult, type TurnCheckState, type TurnChecks } from "../api";
import { errorsToSend, useTurnChecks } from "../checks";
import { t, type MessageKey } from "../i18n";

const STATE: Record<TurnCheckState, MessageKey> = {
  pending: "checks.state.pending",
  running: "checks.state.running",
  passed: "checks.state.passed",
  failed: "checks.state.failed",
  timedOut: "checks.state.timedOut",
  notRunnable: "checks.state.notRunnable",
  cancelled: "checks.state.cancelled",
};

const isFailure = (r: TurnCheckResult) => r.state === "failed" || r.state === "timedOut";

/** Texte du bandeau. */
export function checksSummary(c: TurnChecks): string {
  const count = c.results.length;
  switch (c.state) {
    case "waiting":
      return t("checks.banner.waiting");
    case "running": {
      const i = c.results.findIndex((r) => r.state === "running");
      return t("checks.banner.running", { command: c.results[Math.max(0, i)]?.command ?? "", n: Math.max(0, i) + 1, count });
    }
    case "passed":
      return t("checks.banner.passed", { count });
    case "cancelled":
      return t("checks.banner.cancelled");
    case "failed": {
      const failed = c.results.filter(isFailure).length;
      return failed > 0 ? t("checks.banner.failed", { failed, count }) : t("checks.banner.toFix");
    }
  }
}

function StateIcon({ state }: { state: TurnCheckState }) {
  if (state === "running") return <Loader2 size={13} className="spin" />;
  if (state === "passed") return <Check size={13} />;
  if (state === "notRunnable") return <Wrench size={13} />;
  if (state === "pending") return <Hourglass size={13} />;
  if (state === "cancelled") return <CircleSlash size={13} />;
  return <TriangleAlert size={13} />;
}

function ResultRow({ result: r }: { result: TurnCheckResult }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={"checks-result " + r.state}>
      <div className="checks-result-head">
        <StateIcon state={r.state} />
        <code>{r.command}</code>
        {r.dir && <span className="checks-result-dir">{r.dir}</span>}
        <span className="checks-result-state">
          {r.state === "failed" && r.code != null ? t("checks.state.failedCode", { code: String(r.code) }) : t(STATE[r.state])}
        </span>
        {r.output && (
          <button className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} {t("checks.banner.output")}
          </button>
        )}
      </div>
      {open && <pre className="checks-output">{r.output}</pre>}
    </li>
  );
}

interface Props {
  sessionId: string;
  /** Claude attend un message : les erreurs peuvent lui être envoyées. */
  canSend: boolean;
  onSend: (text: string) => Promise<void>;
  /** Ouvre le réglage des vérifications du projet. */
  onSettings: () => void;
}

export function ChecksBanner({ sessionId, canSend, onSend, onSettings }: Props) {
  const checks = useTurnChecks(sessionId);
  const [sending, setSending] = useState(false);
  // Onglet fermé : personne ne verra le résultat.
  useEffect(() => () => void api.turnChecksCancel(sessionId).catch(() => {}), [sessionId]);
  if (!checks) return null;

  const active = checks.state === "waiting" || checks.state === "running";
  const errors = checks.state === "failed" ? errorsToSend(checks) : null;
  const dismiss = (sent: boolean) => api.turnChecksDismiss(sessionId, sent).catch(() => {});
  const send = async (text: string) => {
    setSending(true);
    try {
      await onSend(text);
      await dismiss(true);
    } catch {
      // Permission ou question à l'écran : rien n'est parti, le bandeau reste.
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={"checks-banner " + checks.state} role="status">
      <div className="checks-banner-head">
        {active ? <Loader2 size={14} className="spin" /> : checks.state === "passed" ? <Check size={14} /> : checks.state === "failed" ? <TriangleAlert size={14} /> : <CircleSlash size={14} />}
        <span className="checks-banner-text">{checksSummary(checks)}</span>
        {active && (
          <button className="btn small ghost" onClick={() => api.turnChecksCancel(sessionId).catch(() => {})}>
            <Square size={12} /> {t("checks.banner.interrupt")}
          </button>
        )}
        {checks.results.some((r) => r.state === "notRunnable") && (
          <button className="btn small" onClick={onSettings}>
            <Settings size={12} /> {t("checks.banner.fix")}
          </button>
        )}
        {errors && (
          <button className="btn small primary" disabled={!canSend || sending} onClick={() => void send(errors)} title={t("checks.banner.sendHint")}>
            <Send size={12} /> {t("checks.banner.send")}
          </button>
        )}
        {!active && (
          <button className="btn small ghost" onClick={() => dismiss(false)} title={t("common.close")}>
            <X size={12} />
          </button>
        )}
      </div>
      {checks.state === "failed" && (
        <ul className="checks-results">
          {checks.results.map((r, i) => (
            <ResultRow key={`${checks.at}-${i}`} result={r} />
          ))}
        </ul>
      )}
    </div>
  );
}
