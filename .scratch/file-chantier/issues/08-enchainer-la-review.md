# Enchaîner la review : lancement, approuvée, conflit, pauses, commit

Status: ready-for-agent
Blocked by: 07

Spec : [../spec.md](../spec.md), section « Review avant le commit »

## Ce qu'on veut

Dans `queueRunner.ts` :

- Ticket constaté `done` et option Review active → lancer la review en mode file (ticket 07) au lieu de commiter tout de suite. Vérifier d'abord que le reviewer spécialisé existe ; sinon la file s'**arrête** (« reviewer <nom> introuvable »).
- Approuvée → commit (si git) puis ticket suivant. En p4, ticket suivant sans rien soumettre.
- Non approuvée → **En pause** « NN review non approuvée », sans commit, **notification système**. « Reprendre » → commit tel quel puis suivant.
- Reviewer ou auteur en *action requise* → **En pause** « NN review : attend ta réponse » ; repart seul quand la boucle reprend.
- Conversation du ticket ou du reviewer fermée pendant la review → la file s'arrête.
- Aucune des deux conversations n'est mise en veille pendant la review.
- Bloc File : « Review 2/3 » sur la ligne du ticket pendant la boucle, puis le hash du commit.
- Message de commit : ligne `Review : approuvée (<reviewer>, <n> itérations)` ou `Review : non approuvée, reprise à la main`.

## Vérifications

- Tests du runner : approuvée → commit + suivant ; non approuvée → pause + notification ; Reprendre → commit avec la bonne ligne ; reviewer introuvable → arrêt.
- À la main : file de deux tickets avec reviewer spécialisé, deux commits portant la ligne Review, aucune fenêtre ouverte, rien de poussé.
