# Lien ticket ↔ conversation

Status: done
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

- Fait. Lien stocké dans `ProjectPrefs.chantier.conversations` (chemin relatif du ticket → identifiants, de la plus ancienne à la dernière). Ajout par l'interface quand `claude` a démarré (`terminalStarted`, dans la même écriture que le rangement en section), pour tout futur prompt qui porte un ticket (lancement direct, worktree, futur prompt lancé plus tard) : `linkConversation` dans `src/modules/chantier/links.ts`. Une nouvelle conversation fermée sans message quitte le lien (`unlinkConversation` dans `dropIfEmpty`). Backend (`chantier.rs`) : `replace_conversation`, appelé par `handoff::apply` (la suite prend la place de la parente, même rang dans l'historique) ; `prune_links`, appelé par `prune_conversations` (supprimée ou mise à la Corbeille → retirée ; archivée → gardée ; ticket sans conversation → retiré). Vue : pastille de la dernière conversation (clic → `openConversationById`), menu « N ▾ » des conversations du ticket quand il y en a plusieurs ; un ticket *À faire* dont la dernière conversation est *en cours* ou *action requise* s'affiche *En cours* (`withLiveConversations`, le lot remonte avec). Choix : un ticket déjà *Fait* ou `wontfix` dans son fichier y reste même si sa conversation tourne encore. Tests Rust : ajout/relance (lecture et aller-retour de la config), hand off, suppression ; l'ajout lui-même est fait côté interface, testé dans `src/__tests__/chantierLinks.test.ts`. Vérification à la main dans l'app pas encore faite.
