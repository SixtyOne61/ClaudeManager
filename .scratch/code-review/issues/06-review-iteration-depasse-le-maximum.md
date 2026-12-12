# La boucle de review fait max+1 passages et affiche « itération 4 sur 3 »

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`Review.iteration` vaut 0 au premier passage et est incrémenté par `review_reviewer_followup` (review/mod.rs:543). L'arrêt `turn.review.iteration >= maxIterations` (loop.ts:408) laisse passer le reviewer à iteration = 0,1,2,3, alors que l'affichage utilise `iteration + 1` (ReviewBanner.tsx:62, loop.ts:103, queue.ts:61).

## Scénario
max = 3, jamais approuvé : 1/3, 2/3, 3/3, **4/3**, puis arrêt `maxIterations`. La file affiche « reviewing 4/3 » ; le commit peut écrire « approuvée (…, 4 itérations) ».

## Piste
Choisir une sémantique unique (arrêt à `iteration + 1 >= max`) et ajouter un test.
