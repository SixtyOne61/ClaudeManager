# Repli visible quand la lecture du terminal échoue

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Quand l'app attend une réaction lue sur l'écran du terminal (changement de mode après Maj+Tab, boîte de confirmation après `/model`, confiance dans le dossier) et ne la reconnaît pas dans le délai prévu, afficher un petit message « Claude Code n'a pas répondu comme prévu » avec un bouton **Ouvrir le terminal** au lieu de rester silencieux.
- Journaliser (console de développement) l'écran lu, pour faciliter la mise à jour des motifs.

## Vérifications

- `npm run build`, `npm run i18n:check`.
