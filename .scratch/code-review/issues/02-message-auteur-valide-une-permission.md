# Un message envoyé à l'auteur peut valider une permission en attente

Status: needs-triage
Catégorie: bug — Gravité: haute — CONFIRMÉ (chemin de code vérifié)
Lignes supprimables: 0

## Constat
`src/modules/review/turns.ts:38-50` `waitIdle` se résout dès que `state !== "running"`, donc aussi pour `state: "waiting"` avec `kind: "permission" | "question"`. `talkOutcome` (l.85) envoie ensuite le message : collage puis `\r`.

## Scénario
L'auteur a une boîte de permission ouverte ; l'utilisateur répond à un fil dans la fenêtre de diff (`sendThreadToAuthor` → `talk` → `waitIdle`). L'Entrée valide l'option surlignée (« 1. Yes »). Contredit les ADR 0004 / 0008 / 0009 (l'app ne répond jamais à une permission). `ApproveBar.useAuthorBusy` ne regarde que `running`.

## Piste
Attendre `activityDisplay(a) === "yours"`, ou échouer si `isAwaitingPermission(a)` (activity.ts:186).
