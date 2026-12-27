// Ce qu'une exécution envoie à Claude, et ce qu'elle lui refuse. Textes envoyés à la
// conversation : non traduits.

import type { ScheduledTask } from "./task";

/**
 * *Rapport* : outils d'édition refusés au lancement. Le shell reste disponible (`git log`) : la
 * consigne et la comparaison de l'état git couvrent le reste.
 */
export const REPORT_DENIED_TOOLS = ["Edit", "Write", "NotebookEdit"];

const READ_ONLY =
  "Lecture seule : ne crée, ne modifie et ne supprime aucun fichier, y compris par une commande du terminal, et ne fais pas de commit. Les commandes qui ne font que lire (`git log`, `git diff`…) sont permises.";

const REPORT =
  "Finis par un compte rendu, dans ton dernier message et en une seule fois : il est enregistré tel quel et sera lu sans le reste de la conversation. Première ligne : un résumé en une phrase. Ensuite : ce qui a été fait, ce qui a été laissé de côté et pourquoi, les points à décider. En Markdown, dans la langue de la demande ci-dessus.";

/** Projets d'un compte rendu global. */
export interface GlobalScope {
  found: { name: string; path: string }[];
  /** Noms des projets dont le dossier est introuvable. */
  missing: string[];
}

function scopeRules({ found, missing }: GlobalScope): string[] {
  const list = found.map((p) => `  - ${p.name} : \`${p.path}\``).join("\n");
  return [
    `La demande porte sur tous les projets ci-dessous, et sur eux seuls. Le dossier courant n'en fait pas partie : utilise leurs chemins complets, entre guillemets dans le terminal (\`git -C "<dossier>" log\`).\n${list}`,
    ...(missing.length > 0 ? [`Dossier introuvable, à signaler dans le compte rendu sans le chercher ailleurs : ${missing.join(", ")}.`] : []),
    "Rends un seul compte rendu pour l'ensemble, qui dit pour chaque projet ce qui le concerne. Un projet illisible n'empêche pas de traiter les autres.",
  ];
}

function editRules({ path, branch }: { path: string; branch: string }): string[] {
  return [
    `Tu travailles dans un worktree git créé pour cette exécution, sur la branche \`${branch}\`. Ne modifie rien en dehors de ce worktree (\`${path}\`), en particulier pas le dossier principal du projet.`,
    "Ne fais pas de commit, ne pousse rien et ne change pas de branche : à la fin, Claude Manager commite tous les fichiers du worktree. N'y laisse donc aucun fichier temporaire.",
    "Les fichiers ignorés par git (dépendances installées, builds) n'y sont pas : installe ce dont tu as besoin pour vérifier ton travail, dans le worktree.",
    "S'il n'y a rien à changer, ne change rien et dis-le.",
  ];
}

const message = (task: ScheduledTask, rules: string[]) =>
  `${task.prompt.trim()}\n\n---\n\nCette conversation est lancée par une tâche planifiée de Claude Manager, sans personne devant l'écran.\n\n${rules.map((r) => `- ${r}`).join("\n")}`;

/** Premier message d'une exécution *Modifier le code*. */
export const editPrompt = (task: ScheduledTask, worktree: { path: string; branch: string }): string => message(task, [...editRules(worktree), REPORT]);

/** Premier message d'une exécution *Rapport*. `scope` : compte rendu global seulement. */
export const reportPrompt = (task: ScheduledTask, scope?: GlobalScope): string => message(task, [...(scope ? scopeRules(scope) : []), READ_ONLY, REPORT]);
