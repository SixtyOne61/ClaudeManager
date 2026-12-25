// Bandeau 💡 des écarts entre les vérifications validées d'un projet et ce qu'il contient (voir
// src-tauri/src/checks/drift.rs) : commande nouvelle, script modifié, commande disparue ou
// impossible à lancer, avec une case par écart. « Appliquer » valide les écarts cochés et refuse
// les autres ; « Ignorer » les refuse tous. Montre aussi ce que Claude a trouvé quand on le lui a
// demandé.

import { useState } from "react";
import { X } from "lucide-react";
import type { CheckDrift, ProjectCheck } from "../api";
import { checksDrifts, RULE_CHECKS_DRIFT, suggestionsOf, useSuggestions } from "../suggestions";
import { t } from "../i18n";

interface Props {
  sessionId: string;
  /** Réponse : écarts acceptés (par clé), les autres étant refusés. */
  onAnswer: (projectKey: string, drifts: CheckDrift[], accepted: ReadonlySet<string>) => void;
}

/** Coché d'avance, sauf ce qui n'a pas de commande à proposer (retrait, nouvel essai). */
export const tickedByDefault = (d: CheckDrift) => d.after !== null;

/** Ce que fait la case d'un écart. */
export function driftLabel(d: CheckDrift): string {
  if (d.kind === "new") return t("checks.drift.new");
  if (d.kind === "changed") return t("checks.drift.changed");
  if (d.kind === "gone") return t(d.after ? "checks.drift.goneReplace" : "checks.drift.gone");
  return t(d.after ? "checks.drift.brokenReplace" : "checks.drift.broken");
}

/** Texte du bandeau. */
export function driftSummary(drifts: CheckDrift[], asked: boolean): string {
  if (asked) return t("checks.drift.found", { count: drifts.length });
  const suspended = drifts.filter((d) => d.before).length;
  return suspended > 0 ? t("checks.drift.suspended", { count: suspended }) : t("checks.drift.newOnly", { count: drifts.length });
}

function Command({ check, old }: { check: ProjectCheck; old?: boolean }) {
  const code = <code>{check.command}</code>;
  return (
    <>
      {old ? <del>{code}</del> : code}
      {check.dir && <span className="checks-result-dir">{check.dir}</span>}
    </>
  );
}

/** Scripts dont le texte diffère, avant et après (npm lance ces textes, pas la commande tapée). */
export function ScriptChanges({ before, after }: { before: Record<string, string>; after: Record<string, string> }) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => before[n] !== after[n]);
  return (
    <>
      {names.map((n) => (
        <span key={n} className="checks-script">
          {n} : {before[n] !== undefined && <del>{before[n]}</del>} {after[n] !== undefined && <code>{after[n]}</code>}
        </span>
      ))}
    </>
  );
}

export function ChecksDrift({ sessionId, onAnswer }: Props) {
  const suggestion = suggestionsOf(useSuggestions(), sessionId).find((s) => s.rule === RULE_CHECKS_DRIFT);
  // Écarts dont la case n'est plus dans son état de départ.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  if (!suggestion) return null;
  const { projectKey, drifts, asked } = checksDrifts(suggestion);
  const isTicked = (d: CheckDrift) => tickedByDefault(d) !== toggled.has(d.key);
  const accepted = new Set(drifts.filter(isTicked).map((d) => d.key));
  const toggle = (key: string) =>
    setToggled((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <div className="suggestion-banner checks-proposal" role="status">
      <span className="suggestion-banner-icon" aria-hidden>
        💡
      </span>
      <span className="suggestion-banner-text">{driftSummary(drifts, asked)}</span>
      <button className="btn small primary" disabled={accepted.size === 0} onClick={() => onAnswer(projectKey, drifts, accepted)} title={t("checks.drift.applyHint")}>
        {t("checks.drift.apply")}
      </button>
      <button className="btn small ghost" onClick={() => onAnswer(projectKey, drifts, new Set())} title={t("checks.drift.ignoreHint")}>
        <X size={12} /> {t("suggestions.banner.dismiss")}
      </button>
      <ul className="checks-proposal-list">
        {drifts.map((d) => (
          <li key={d.key}>
            <label className="checkbox">
              <input type="checkbox" checked={isTicked(d)} onChange={() => toggle(d.key)} />
              <span className="checks-result-state">{driftLabel(d)}</span>
              {d.before && d.kind !== "changed" && <Command check={d.before} old={!!d.after} />}
              {d.after && <Command check={d.after} />}
              {d.kind === "new" && d.after && <span className="checks-result-state">{t("suggestions.checks.patterns", { patterns: d.after.patterns.join(", ") })}</span>}
              {d.after && <ScriptChanges before={d.kind === "changed" ? (d.before?.scripts ?? {}) : {}} after={d.after.scripts ?? {}} />}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
