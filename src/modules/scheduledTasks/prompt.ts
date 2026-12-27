// Ce qu'une exécution envoie à Claude, et ce qu'elle lui refuse. Textes envoyés à la
// conversation : non traduits.

import type { CleanSetup } from "../../api";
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

/** Tapé dans la conversation quand la limite d'utilisation est remise à zéro. */
export const RESUME_RUN_MESSAGE = "La limite d'utilisation est remise à zéro : reprends la tâche là où tu t'étais arrêté, avec les mêmes consignes, et finis par le compte rendu demandé.";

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

/** Ce qu'une exécution *Nettoyer sur place* doit savoir. */
export interface CleanScope extends CleanSetup {
  /** Dossier du projet. */
  path: string;
  /** Worktrees que l'app garde pour ses propres exécutions *Modifier le code*. */
  worktrees: string[];
}

const codeList = (items: string[]) => items.map((x) => `  - \`${x}\``).join("\n");

/**
 * Commande de mise à la Corbeille (src-tauri/src/trash_command.rs). Sous Windows, PowerShell n'attend la
 * fin de l'app, qui n'a pas de console, que si sa sortie est lue.
 */
function trashRule(exe: string, mac: boolean): string {
  const bash = `\`"${mac ? exe : exe.replace(/\\/g, "/")}" trash "<chemin>"\``;
  const command = mac ? bash : `${bash} avec l'outil Bash, ou \`& "${exe}" trash "<chemin>" | Out-String\` avec PowerShell (garde \`| Out-String\`)`;
  return `Supprime **uniquement** en mettant à la Corbeille, avec cette commande : ${command}. Elle accepte plusieurs chemins, sans caractère générique, et affiche pour chacun sa taille. Jamais de suppression définitive : ni \`rm\`, ni \`del\`, ni \`Remove-Item\`, ni \`git clean\`, ni \`git worktree remove\`, ni commande de nettoyage d'un outil (\`cargo clean\`, \`npm cache clean\`…), et ne vide pas la Corbeille.`;
}

function cleanRules({ path, exe, dataDirs, open, worktrees }: CleanScope, mac: boolean): string[] {
  return [
    `Tu nettoies sur place le projet \`${path}\`. Ne supprime rien en dehors de ce dossier et des données de Claude Code de ce projet${dataDirs.length > 0 ? ` :\n${codeList(dataDirs)}` : "."}`,
    "Dans les données de Claude Code, ne supprime que de vieilles conversations (fichier `<identifiant>.jsonl` et dossier du même nom). Ne touche jamais au dossier `memory`, la mémoire du projet, ni à rien d'autre.",
    trashRule(exe, mac),
    "Si la commande échoue (ligne `ERREUR`, code de sortie 1), par exemple pour un dossier trop gros pour la Corbeille, l'élément est resté en place : laisse-le, n'essaie pas de le supprimer autrement ni par morceaux, et signale-le dans le compte rendu.",
    "Ne supprime, ne modifie et ne déplace aucun fichier suivi par git, et ne fais pas de commit. Avant de supprimer un dossier, vérifie qu'il n'en contient aucun (`git ls-files -- \"<chemin>\"` ne doit rien afficher).",
    `Ne touche pas aux conversations ouvertes (fichier \`<identifiant>.jsonl\` et dossier du même nom), ni au worktree où l'une d'elles tourne${open.length > 0 ? ` :\n${codeList(open)}\n  Cette liste` : ". La liste des conversations ouvertes, vide,"} date du lancement : ne touche pas non plus à une conversation modifiée depuis, dont celle-ci.`,
    `Ne touche pas à un worktree qui a du travail non commité (\`git status\`) ou des commits non fusionnés${worktrees.length > 0 ? `, ni à ceux-ci, gardés par Claude Manager :\n${codeList(worktrees)}` : "."}`,
    "Dans le compte rendu, liste chaque élément mis à la Corbeille avec son chemin et sa taille, et ceux qui ont été refusés. Rappelle que l'espace disque n'est libéré qu'une fois la Corbeille vidée.",
    "S'il n'y a rien à nettoyer, ne supprime rien et dis-le.",
  ];
}

const message = (task: ScheduledTask, rules: string[]) =>
  `${task.prompt.trim()}\n\n---\n\nCette conversation est lancée par une tâche planifiée de Claude Manager, sans personne devant l'écran.\n\n${rules.map((r) => `- ${r}`).join("\n")}`;

/** Premier message d'une exécution *Modifier le code*. */
export const editPrompt = (task: ScheduledTask, worktree: { path: string; branch: string }): string => message(task, [...editRules(worktree), REPORT]);

/** Premier message d'une exécution *Nettoyer sur place*. */
export const cleanPrompt = (task: ScheduledTask, scope: CleanScope, mac: boolean): string => message(task, [...cleanRules(scope, mac), REPORT]);

/** Premier message d'une exécution *Rapport*. `scope` : compte rendu global seulement. */
export const reportPrompt = (task: ScheduledTask, scope?: GlobalScope): string => message(task, [...(scope ? scopeRules(scope) : []), READ_ONLY, REPORT]);
