# Rouvrir les onglets au démarrage

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : UX.

## Constat

La liste des onglets part toujours vide (`src/App.tsx:228`). Après un redémarrage ou une mise à jour, il faut rouvrir chaque conversation.

## Ce qu'on veut

- Au démarrage, les onglets reviennent dans le même ordre, avec le même onglet affiché.
- Ceux en arrière-plan sont **en veille** : aucun `claude` lancé avant qu'on les affiche. L'onglet affiché se relance normalement.
- Aucun message n'est envoyé : seul `claude --resume` est lancé, à l'affichage.
- Conversation supprimée, archivée ou au dossier disparu : ignorée. Nouvelle conversation sans message : non reprise.
- Le contrôle « ouverte ailleurs » reste fait avant tout lancement.
- Page rechargée sans redémarrage : les terminaux déjà ouverts sont retrouvés, sans doublon.
- Réglage pour désactiver, actif par défaut.

## Vérifications

- Tests TS : ordre, onglet affiché, conversations disparues ignorées.
- Essai réel avec plusieurs onglets : un seul `claude` au démarrage.
