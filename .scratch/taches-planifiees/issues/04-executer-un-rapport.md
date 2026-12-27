# Exécuter un rapport sur un projet

Status: done
Blocked by: 03

Spec : [../spec.md](../spec.md), « Déroulement d'une exécution »

## Ce qu'on veut

Première tranche complète : « Lancer maintenant » sur une tâche *Rapport* d'un seul projet, jusqu'au CR enregistré.

- `pty_new_session` accepte le mode de permission et les outils refusés. Ces options doivent aussi valoir quand la conversation est relancée.
- Conversation nommée « `<tâche>` · `<date>` », rangée dans son projet, sans afficher son onglet ni prendre le focus. Jamais mise en veille pendant l'exécution.
- *Rapport* : outils d'édition refusés et consigne de lecture seule. État git comparé avant et après ; un écart devient un avertissement du CR.
- Suivi au niveau de l'app, vue fermée ou non. Extraire de `src/modules/chantier/queueRunner.ts` ce qui est commun au lieu de le recopier.
- *Action requise* → *Attend ta réponse*, puis reprise quand l'utilisateur a répondu.
- Fin : état *à toi* et aucune tâche de fond. Le dernier message de Claude est copié tel quel comme CR, avec les faits connus de l'app, puis le terminal est fermé.
- Échecs, **Arrêter** avec confirmation, et app fermée pendant l'exécution : voir la spec.

## À vérifier

- Mode `auto` : disponibilité selon le compte et le modèle, et comportement s'il est refusé. Noter le résultat en commentaire.

## Vérifications

- Tests : extraction du CR, fin avec une tâche de fond en cours, échecs, app fermée. Les tests de la file du Chantier passent toujours.
- À la main : un rapport complet, une permission demandée, un arrêt.

## Comments

- Fait. Suivi commun avec la file : `src/unattended.ts` (fin de tour, limite, erreur, permission, fermeture). Exécution : `src/modules/scheduledTasks/runner.ts`. Compte rendu et état git : `src-tauri/src/scheduled_tasks.rs`. Tests : `src/__tests__/scheduledTasksRunner.test.ts`, `src/__tests__/ptyRights.test.ts`.
- **Mode `auto`** (Claude Code 2.1.358) :
  - Disponibilité, d'après la [documentation](https://code.claude.com/docs/en/permission-modes) : tous les abonnements et fournisseurs, avec Opus 4.6 et plus, Sonnet 4.6 et plus, Haiku 5.5 ou Fable. Un administrateur peut le couper (`permissions.disableAutoMode`).
  - Essayé sur ce compte avec `claude -p` : accepté avec Sonnet 5.6 et Haiku 5.5. `Edit`, `Write` et `NotebookEdit` refusés au lancement ne sont plus dans la liste des outils.
  - Indisponible : d'après la documentation, la conversation démarre en mode *Manuel*, sans erreur. L'exécution passe donc *Attend ta réponse* à la première permission. Pas essayé.
  - Après 3 actions bloquées de suite, ou 20 en tout, `auto` redemande les permissions : même effet.
  - Pas vérifié : un message affiché une seule fois au premier usage d'`auto` pourrait retenir le lancement.
- « Lancer maintenant » est grisé pour ce qui n'est pas encore pris en charge : plusieurs projets, compte rendu global, autres actions (tickets 07 à 09).
- Limite d'utilisation : *Attend ta réponse* en attendant le ticket 10. L'exécution repart quand l'utilisateur relance la conversation.
- Interrompue (Échap) : *Attend ta réponse*, pas *Terminée*.
- Raison d'échec ajoutée : `noReport` (Claude a fini sans message). Avertissement ajouté : `notCompared` (état git illisible à la fin).
- Échec au lancement : l'onglet reste ouvert, pour voir ce qui bloque (question de confiance du dossier, par exemple). Dans les autres cas, le terminal est fermé.
- Droits (mode, outils refusés) gardés par « Relancer » dans l'onglet de l'exécution. Une conversation rouverte plus tard depuis la liste reprend les droits habituels : à trancher au ticket 05 pour « Discuter ».
- Vérifié sur la maquette (`npm run dev`) : rapport complet, permission demandée, arrêt. Reste à faire dans l'app avec le vrai Claude Code.
