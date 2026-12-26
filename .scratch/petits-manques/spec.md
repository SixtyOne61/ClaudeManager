# Petits manques : écran Skills et conversations hors projet

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Hors projet*, *Projet*). Origine : [feuille de route](../../docs/roadmap.md).

## Objectif

Supprimer les deux seules raisons qui font encore ouvrir Claude Desktop : consulter ses skills, et discuter en dehors d'un projet.

## Écran Skills

- Vue en onglet, ouverte depuis la barre latérale et la palette de commandes. Elle fait partie du cœur : elle ne dépend pas du module Skills, qui gère les propositions.
- Liste groupée par origine : personnel, projet, plugin. Un sélecteur choisit le projet dont on montre les skills. Recherche sur le nom et la description, sans tenir compte des accents ni des majuscules.
- Un skill choisi montre sa description, son chemin et son contenu mis en forme.
- Actions : **Ouvrir le fichier** (éditeur par défaut) et **Ouvrir le dossier**.
- **Consultation seulement** : ni modification, ni désactivation, ni suppression.
- Les commandes intégrées de Claude Code et les skills sans fichier local (claude.ai) ne sont pas listés.

## Conversations hors projet

- Entrée fixe **Hors projet** (anglais : *No project*) en haut de la barre latérale, au-dessus des catégories, toujours présente. Elle ne se déplace pas, ne s'archive pas et ne se supprime pas.
- Un **seul dossier commun**, créé par l'app dans ses données : Claude Code ne demande qu'une fois d'y faire confiance. L'app ne répond pas à cette demande.
- Le reste marche comme dans un projet : sections, couleurs, recherche, archives, hand off, futurs prompts. Ni worktree, ni Chantier, ni review, ni Changements.
- **Ouvrir le dossier** est proposé, car l'agent peut y créer des fichiers.

## Hors périmètre

- Déplacer une conversation hors projet vers un projet.
- Reprendre les conversations de l'onglet Chat de Claude Desktop ou de claude.ai.
