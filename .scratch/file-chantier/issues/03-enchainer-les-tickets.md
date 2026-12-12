# Enchaîner les tickets

Status: done
Blocked by: 02

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- **Démarrer / Pause / Arrêter** branchés au modèle du ticket 01.
- Lancement d'un ticket par le même chemin que le bouton Lancer (`ticketPrompt` → `launchPendingPrompt`), sans dupliquer : nom, section du lot, lien ticket ↔ conversation.
- Avant chaque lancement, relire le chantier (`Board`) pour décider : lancer, sauter, s'arrêter.
- Suivre l'état de la conversation du ticket en cours (activité des hooks, comme la pastille) : *à toi* → relire le ticket après un court délai de stabilisation (la surveillance de `.scratch` du ticket 03 du Chantier ne tourne que vue ouverte : la file doit relire elle-même), *action requise* → pause, retour *en cours* → reprise, conversation fermée / supprimée → arrêt. Le suivi doit marcher **vue Chantier fermée** : il vit au niveau de l'app, pas dans le composant de la vue.
- La conversation du ticket en cours n'est jamais mise en veille (même règle que « Garder éveillé »).
- Avertissement avant de démarrer si une autre conversation du projet tourne dans le même dossier.
- Notification système quand la file s'arrête ou se termine (réglage existant).

## Vérifications

- À la main sur un petit lot factice (trois tickets triviaux, l'un `ready-for-human`, l'un bloqué) : enchaînement, saut, arrêt sur blocage, arrêt sur un ticket laissé `claimed`, pause sur une permission puis reprise, Pause et Arrêter pendant un ticket, vue Chantier fermée pendant la file.

## Comments

- Fait. `src/modules/chantier/queueRunner.ts`, démarré dans App.tsx (`startQueueRunner`, `launchQueuedTicket` : section du lot, nom, lien, sans fenêtre de worktree ni futur prompt). Fin de tour → ticket relu trois fois à 2,5 s d'intervalle ; conversation fermée → 4 s d'attente (hand off). La conversation du ticket en cours n'est jamais mise en veille et ne donne pas de notification de fin de tour (`isQueueConversation`, comme un tour tapé par l'app) ; notifications de la file par `notifySystem` (notify.ts). Avertissement avant de démarrer si d'autres conversations tournent dans le dossier du projet (commit actif). L'onglet du ticket lancé s'affiche, comme pour « Lancer ». Vérification à la main pas encore faite.
