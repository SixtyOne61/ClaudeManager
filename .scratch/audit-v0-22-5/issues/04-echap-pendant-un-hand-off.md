# Échap dans le terminal pendant un hand off compte comme une fin de tour

Status: done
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

## Comments

**Essai réel : pas fait, reste à faire par l'utilisateur.** Lancer un hand off, taper Échap dans le terminal pendant la rédaction du résumé, et vérifier : message « Hand off annulé », pas de suite, parente non archivée. Les tests simulent l'activité `Interrupt` ; ils ne couvrent pas sa détection après un vrai Échap (ligne `[Request interrupted…]` du `.jsonl`, ou lecture de l'écran).

**Texte partiel dans le `.jsonl` : toujours non vérifié.** Une seule interruption trouvée dans les conversations de ce poste, sans texte de l'agent juste avant : pas de conclusion possible. La correction n'en dépend pas : après une interruption, la réponse n'est plus lue.

**Autres appels de `waitForTurnEnd`**, qui répond maintenant `interrupted` :

- `searchChecks` (`src/checks.ts`) : la réponse interrompue n'est plus lue, la recherche est signalée comme arrêtée avant la fin.
- Analyse des skills (`src/modules/skills/analysis.ts`) : la réponse interrompue n'est plus lue ni enregistrée.
- Review et fils de commentaires (`src/modules/review/turns.ts`) : inchangé, la réponse déjà écrite est toujours lue. La compter comme un échec arrêterait la boucle de review.
