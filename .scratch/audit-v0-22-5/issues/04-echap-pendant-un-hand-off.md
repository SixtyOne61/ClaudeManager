# Échap dans le terminal pendant un hand off compte comme une fin de tour

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : moyenne. À confirmer.

## Constat

- `waitForTurnEnd` (`src/handoff.ts:151`) répond « done » pour toute activité de type `turn`. Une interruption (`event: "Interrupt"`) a ce type.
- Le bouton « Arrêter » annule bien le hand off, mais Échap tapé dans le terminal ne passe pas par `cancelHandoff`.
- `handoff::last_reply` lit alors le texte déjà écrit. S'il y en a, la suite est créée avec un résumé incomplet et la parente est archivée. Sans texte, le hand off échoue sans dommage.
- Non vérifié : Claude Code écrit-il un texte partiel dans le `.jsonl` à l'interruption ?

## Ce qu'on veut

- Une interruption pendant la rédaction du résumé annule le hand off, comme « Arrêter » : pas de suite, parente non archivée.
- Vérifier les autres appels de `waitForTurnEnd` avant de changer son résultat.

## Vérifications

- Test TS : en cours → `Interrupt` → annulé ; en cours → `Stop` → terminé.
- Essai réel : Échap dans le terminal pendant la rédaction.
