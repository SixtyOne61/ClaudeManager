# Repli visible quand la lecture du terminal échoue

Status: done

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Quand l'app attend une réaction lue sur l'écran du terminal (changement de mode après Maj+Tab, boîte de confirmation après `/model`, confiance dans le dossier) et ne la reconnaît pas dans le délai prévu, afficher un petit message « Claude Code n'a pas répondu comme prévu » avec un bouton **Ouvrir le terminal** au lieu de rester silencieux.
- Journaliser (console de développement) l'écran lu, pour faciliter la mise à jour des motifs.

## Vérifications

- `npm run build`, `npm run i18n:check`.

## Comments

Fait : bandeau « Claude Code n'a pas répondu comme prévu » + **Ouvrir le terminal** (TerminalView), pour le mode après Maj+Tab (2,5 s), `/model` sans confirmation ni « Set model to » (3 s) et le démarrage sans question de confiance reconnue ni `SessionStart` (30 s). L'écran lu est journalisé par `console.warn`. Vérifié dans l'aperçu (`/model` sans réponse du faux terminal).
