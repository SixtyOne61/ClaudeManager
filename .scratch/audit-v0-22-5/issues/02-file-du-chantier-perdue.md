# La file du Chantier est écrasée si sa lecture échoue

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : moyenne (perte de données, rare). Certain dans le code.

## Constat

`chantier_queue::load` (`src-tauri/src/chantier_queue.rs:16`) renvoie `Null` pour un `queues.json` absent, corrompu ou verrouillé, sans distinction ni copie. `loadQueues` (`src/modules/chantier/queueStore.ts:25`) part alors d'une liste vide, et le prochain `updateQueue` écrase le fichier.

## Ce qu'on veut

- Même principe que `scheduled_tasks::load` : fichier absent → vide ; JSON invalide → copie `.bad-<date>` puis vide ; fichier illisible → erreur.
- En cas d'erreur, l'interface la montre et n'enregistre rien par-dessus le fichier tant qu'il n'a pas été lu.
- `load` est aussi appelé par les hooks (`checks/turn.rs`) : ils doivent continuer sans file en cas d'erreur, et ne pas multiplier les copies `.bad-`.

## Vérifications

- Tests Rust : absent, JSON invalide (copie faite, contenu identique), illisible (erreur).
- Test TS : chargement en erreur, puis modification d'une file → aucun enregistrement.
