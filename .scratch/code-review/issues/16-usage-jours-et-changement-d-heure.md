# Tableau d'usage : jours décalés sur une période qui chevauche un changement d'heure

Status: needs-triage
Catégorie: bug — Gravité: basse — CONFIRMÉ
Lignes supprimables: ~12

## Constat
`src/usage.ts:97` envoie un seul `offsetMin` (celui de maintenant) ; `src-tauri/src/usage.rs:226-239` `local_day` l'applique à toute la période de 7/30 jours. Les clés de jour TS sont dans le vrai calendrier local.

## Scénario
Période de 30 jours couvrant fin mars / fin octobre : réponses d'une heure frontière rangées dans le mauvais jour ; celles du premier jour sortent des `keys` de `fillDays` (absentes du graphique, comptées dans les conversations).

## Piste
Regrouper par jour côté TS à partir des horodatages (l'algorithme « civil from days » Rust devient inutile), ou envoyer les bornes UTC de chaque jour.
