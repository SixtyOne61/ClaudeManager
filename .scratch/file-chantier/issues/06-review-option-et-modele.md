# Review avant le commit : option, modèle de la file et transitions

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md), section « Review avant le commit »

## Ce qu'on veut

- Option `review` de la file (`src/modules/chantier/queue.ts`) : aucune, reviewer de base, ou nom d'un reviewer spécialisé. Retenue dans `queues.json` ; défaut dans les réglages du module Chantier (*Aucune*), réglable dans l'onglet Chantier.
- Menu **Review avant le commit** dans le bloc File (`QueuePanel.tsx`) : *Aucune*, *Reviewer de base*, puis les reviewers spécialisés (même liste que `ReviewerMenu`). Masqué si le module Review est désactivé ou sans gestion de versions ; grisé en git si « Un commit par ticket » est décoché (« nécessite un commit par ticket »).
- Option ignorée (traitée comme *Aucune*) quand le module Review est désactivé, sans perdre sa valeur.
- Transitions pures dans le modèle de la file : ticket `done` → étape **review** (itération courante / maximum) avant le commit ; review approuvée → commit puis ticket suivant ; non approuvée → **En pause** (« NN review non approuvée ») ; « Reprendre » depuis cette pause → commit tel quel puis suivant ; pause « review : attend ta réponse » levée quand la boucle repart ; reviewer introuvable → **Arrêtée**.
- Vérification à **Démarrer** : un reviewer spécialisé absent empêche de démarrer.

## Vérifications

- Tests du modèle (`src/__tests__/chantierQueue.test.ts`) pour chaque transition ci-dessus, et pour l'option ignorée module désactivé.
- À la main : le menu apparaît / disparaît avec le module Review, se grise avec l'option de commit.
