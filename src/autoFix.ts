// Correction automatique (voir GLOSSARY.md, ADR 0017 et .scratch/correction-automatique/spec.md) :
// décisions pures, sans effet. À la fin d'un tour, l'app envoie elle-même les erreurs des
// vérifications à Claude, ou s'arrête et dit pourquoi. Dans le doute, elle n'envoie rien.
//
// - autoFixSettings(checks)      réglage d'un projet (coupé si ses vérifications le sont)
// - autoFixDecision(turn, ctx)   envoyer, ou arrêter avec la cause ; null : vérifications en cours
//
// « Interrompre », un message de l'utilisateur ou un onglet fermé arrêtent la boucle sans passer
// par ici : ce sont des évènements, pas un résultat de vérification.

import type { ProjectChecks, TurnChecks, TurnUnchecked } from "./api";
import { activityDisplay, awaitsBackground, type Activity } from "./activity";
import { clampInt } from "./util";

/** Bornes du nombre d'envois (mêmes valeurs dans src-tauri/src/checks/mod.rs, `AutoFixMax`). */
export const AUTO_FIX_MIN = 1;
export const AUTO_FIX_MAX = 5;
const AUTO_FIX_DEFAULT = 2;

interface AutoFixSettings {
  enabled: boolean;
  /** Envois au plus. */
  max: number;
}

export function autoFixSettings(checks: ProjectChecks): AutoFixSettings {
  return { enabled: checks.enabled && !!checks.autoFix, max: clampInt(checks.autoFixMax ?? AUTO_FIX_DEFAULT, AUTO_FIX_MIN, AUTO_FIX_MAX) };
}

export type AutoFixStop =
  | "passed" // vérifications réussies
  | "max" // nombre maximal d'envois atteint
  | "unchanged" // Claude n'a modifié aucun fichier
  | "notRunnable" // commande impossible à lancer, suspendue ou retirée
  | "interrupted" // vérifications interrompues
  | "error" // limite d'utilisation ou erreur d'API
  // Une condition d'envoi manque :
  | "disabled" // option coupée
  | "timedOut" // vérification arrêtée après 10 minutes
  | "notYours" // la conversation n'attend pas simplement le prochain message
  | "draft" // l'utilisateur écrit la suite
  | "sharedFolder"; // une autre conversation travaille dans le même dossier

export type AutoFixDecision = { action: "send" } | { action: "stop"; cause: AutoFixStop };

export interface AutoFixContext {
  settings: AutoFixSettings;
  /** Envois déjà faits depuis le dernier message de l'utilisateur. */
  sent: number;
  /** État de la conversation (null : fermée). */
  activity: Activity | null;
  /** La conversation est prise : modification d'un message, questions de Claude sans réponse,
   *  hand off ou review en cours. */
  editing: boolean;
  /** La zone de saisie n'est pas vide. */
  draft: boolean;
  /** Une autre conversation ouverte dans l'app travaille dans le même dossier. */
  sharedFolder: boolean;
}

/** `turn` : résultat des vérifications, ou tour fini sans rien à vérifier. */
export function autoFixDecision(turn: TurnChecks | TurnUnchecked, ctx: AutoFixContext): AutoFixDecision | null {
  if ("state" in turn && (turn.state === "waiting" || turn.state === "running")) return null;
  const cause = stopCause(turn, ctx);
  return cause ? { action: "stop", cause } : { action: "send" };
}

function stopCause(turn: TurnChecks | TurnUnchecked, ctx: AutoFixContext): AutoFixStop | null {
  if (ctx.activity?.kind === "error") return "error";
  // Rien de relancé : option ou vérifications coupées, sinon commande en échec suspendue ou retirée.
  if (!("state" in turn)) return !ctx.settings.enabled ? "disabled" : turn.changed ? "notRunnable" : "unchanged";
  const any = (state: TurnChecks["results"][number]["state"]) => turn.results.some((r) => r.state === state);
  if (turn.missed || any("notRunnable")) return "notRunnable";
  // Interrompues après un premier échec, elles sont notées en échec : l'utilisateur a dit stop.
  if (turn.state === "cancelled" || any("cancelled")) return "interrupted";
  if (turn.state === "passed") return "passed";
  if (!ctx.settings.enabled) return "disabled";
  if (any("timedOut")) return "timedOut";
  if (ctx.sent >= ctx.settings.max) return "max";
  if (!isYoursAfterTurn(ctx.activity) || ctx.editing) return "notYours";
  if (ctx.draft) return "draft";
  if (ctx.sharedFolder) return "sharedFolder";
  return null;
}

/** *À toi* après une fin de tour normale : ni lancement, ni tour interrompu, ni tâche de fond. */
function isYoursAfterTurn(a: Activity | null): boolean {
  return activityDisplay(a) === "yours" && a?.kind === "turn" && a.event !== "Interrupt" && !awaitsBackground(a);
}
