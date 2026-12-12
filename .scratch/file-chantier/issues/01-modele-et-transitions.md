# Modèle de la file et transitions

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Types dans `api.ts` : la file d'un projet (`ProjectPrefs.chantier.queue`) avec ses tickets (chemin relatif, lot, état par ticket : en attente, en cours + conversation, réussi + hash, déjà fait, ignoré, échec + raison), ses options et son état (Prête, En marche, En pause + raison, Attente de la limite + heure, Arrêtée + raison, Terminée).
- Module pur `src/modules/chantier/queue.ts`, sans React ni appel à l'app :
  - composer : ajouter un ticket, mettre un lot en file (tickets *À faire*, par numéro, sans `ready-for-human` si l'option est active), monter / descendre, retirer, vider ; refuser un doublon, un ticket *Fait* ou `wontfix` ;
  - avertissement « bloqué par NN, absent de la file » ;
  - décider du prochain pas à partir de l'état du chantier (`Board` relu) : lancer tel ticket, sauter (déjà fait / ignoré), s'arrêter (bloqué), terminer ;
  - transitions sur les évènements : conversation *à toi* (réussi ou échec selon le statut relu), *action requise* (pause), redevenue *en cours* (reprise), erreur `rate_limit` (attente ou pause selon l'option), conversation fermée / supprimée (arrêt), Pause / Arrêter / Démarrer de l'utilisateur ;
  - à la relecture de `config.json` après redémarrage : *En marche* / *Attente de la limite* → *En pause* (« app redémarrée »).
- Options par défaut dans les réglages du module (`ChantierSettings`).

## Vérifications

- Tests Vitest (`src/__tests__/chantierQueue.test.ts`) : composition (lot avec `ready-for-human`, doublon, ticket fait), ordre, avertissement de blocage, chaque transition ci-dessus, ticket devenu `ready-for-human` avant son tour, ticket bloqué à son tour, file terminée, retour en pause après redémarrage.

## Comments

- Fait. `src/modules/chantier/queue.ts` (composer, `blockWarning`, `nextStep`, `reduce`, `limitResumeAt`, messages tapés et message du commit) ; tests Vitest `src/__tests__/chantierQueue.test.ts`. Écart avec la spec : la file n'est pas dans `config.json` mais dans `queues.json` (`src/modules/chantier/queueStore.ts`, `src-tauri/src/chantier_queue.rs`) : les enregistrements de la configuration partent d'un état parfois ancien et l'écraseraient. Options par défaut : `ChantierSettings.queue` (Rust `chantier::QueueOptions`). Un ticket lancé par la file, en échec puis fini à la main, est compté réussi au tour suivant (`doneByHand`, commit compris). Évènement `requeue` : ticket resté en cours dont la conversation est fermée (app redémarrée), relancé par « Reprendre ».
