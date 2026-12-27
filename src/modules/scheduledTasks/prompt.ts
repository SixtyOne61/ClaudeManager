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

/** Premier message d'une exécution *Rapport*. */
export const reportPrompt = (task: ScheduledTask) =>
  `${task.prompt.trim()}\n\n---\n\nCette conversation est lancée par une tâche planifiée de Claude Manager, sans personne devant l'écran.\n\n- ${READ_ONLY}\n- ${REPORT}`;
