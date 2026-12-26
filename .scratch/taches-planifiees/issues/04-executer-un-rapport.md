# Exécuter un rapport sur un projet

Status: ready-for-agent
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
