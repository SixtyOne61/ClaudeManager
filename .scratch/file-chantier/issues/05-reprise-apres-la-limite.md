# Reprise après la limite d'utilisation et ordinateur éveillé

Status: done
Blocked by: 03

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Sur l'erreur `rate_limit` de la conversation du ticket en cours : option active → *Attente de la limite* jusqu'à la remise à zéro de la fenêtre pleine (`UsageLimits`) + 1 min, nouvel essai toutes les 15 min si l'heure est inconnue ; option inactive → *En pause*.
- À l'heure dite : fermer le menu de la limite s'il est encore ouvert (en choisissant l'option qui attend / ferme, reconnue à l'écran comme la carte du menu de la limite, jamais à l'aveugle), puis taper le message de reprise de la spec par le chemin normal d'envoi d'un message (qui attend déjà qu'aucune boîte ne soit ouverte). Si la limite est encore atteinte, nouvelle attente.
- L'heure de reprise est affichée dans le bloc File ; notification système au passage en attente.
- Tant que la file est *En marche* ou *Attente de la limite* : empêcher la mise en veille de l'ordinateur (Windows `SetThreadExecutionState`, macOS `IOPMAssertion`), relâché dès qu'elle s'arrête, se termine ou passe en pause.

## Vérifications

- Test Vitest du calcul de l'heure de reprise (fenêtre 5 h pleine, hebdomadaire pleine, les deux, inconnue).
- À la main : simuler la limite (le mock de dev émet déjà `rate_limit`) et vérifier attente, reprise, nouvelle attente. Relever à l'écran le libellé exact des options du menu de la limite avant de choisir celle à envoyer.

## Comments

- Fait. Attente calculée par `limitResumeAt` (tests Vitest) ; à l'heure dite, relecture des limites (remise à zéro repoussée → nouvelle attente), menu reconnu à l'écran (`registerScreen` dans TerminalView) : option contenant « wait » choisie, sinon Échap si la boîte parle de limite, sinon pause « menu non reconnu ». Puis `RESUME_MESSAGE`. Ordinateur éveillé : `keep_awake` (Windows `SetThreadExecutionState` sur un fil dédié, macOS `caffeinate -i -w`), tenu tant qu'une file est *En marche* ou *Attente de la limite*. Libellé exact des options du menu de la limite pas encore relevé à l'écran : à vérifier à la main.
