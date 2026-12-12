# Bloc File dans la vue Chantier

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Bloc **File** en haut de la vue Chantier (`ChantierView.tsx`), visible dès qu'elle contient un ticket : état de la file, liste des tickets avec leur état (et plus tard le hash du commit), monter / descendre / retirer, « Vider la file », les trois options (commit masqué hors git), boutons Démarrer / Pause / Arrêter (branchés au ticket 03 ; ici seulement l'affichage).
- Menu ▾ d'un ticket : « Ajouter à la file ». Ligne d'un lot : « Mettre le lot en file ».
- Avertissement « Bloqué par NN, absent de la file » sur la ligne concernée.
- Réglages du module (onglet Chantier) : valeurs par défaut des trois options.
- Persistance dans `config.json` par le chemin habituel de la configuration.
- Textes en français et en anglais (`src/i18n/*/chantier.ts`) ; mot anglais : *Queue*.

## Vérifications

- À la main : composer une file depuis un lot avec un ticket `ready-for-human` (option active et inactive), réordonner, retirer, redémarrer l'app et retrouver la file.

## Comments

- Fait. `src/modules/chantier/QueuePanel.tsx` (état, tickets, monter / descendre / retirer, options, Démarrer / Reprendre / Pause / Arrêter / Vider), branché dans `ChantierView.tsx` : « Ajouter à la file » dans le menu ▾ d'un ticket (si `canAdd`), icône « Mettre le lot en file » sur la ligne d'un lot (si des tickets sont à ajouter), badge « En file » sur un ticket de la file. Options par défaut dans l'onglet Chantier des réglages. Textes fr / en (`chantier.queue.*`). Vérification à la main pas encore faite.
