# Lien ticket ↔ conversation

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Au lancement (ticket 04, y compris un futur prompt créé depuis un ticket puis lancé), l'app ajoute la conversation à la liste du ticket dans `config.json`.
- Le ticket affiche la pastille d'état de sa dernière conversation ; clic → ouvre la conversation ; un menu liste les précédentes.
- Conversation liée *en cours* ou *action requise* → le ticket est affiché dans le groupe En cours, même si `Status:` n'a pas changé.
- Hand off : la suite remplace la parente dans le lien (à côté de `handoff::apply`).
- Conversation supprimée ou à la corbeille → retirée du lien. Lien conservé quand le ticket est fait.

## Vérifications

- Tests Rust : ajout, relance (historique), hand off, suppression.
- À la main : lancer un ticket → pastille sur le ticket et passage en En cours ; hand off de la conversation → le ticket pointe vers la suite.

## Comments
