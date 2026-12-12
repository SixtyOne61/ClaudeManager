# updateConfig part d'une config périmée ; scans concurrents non ordonnés

Status: needs-triage
Catégorie: bug — Gravité: moyenne — PLAUSIBLE (fenêtre courte)
Lignes supprimables: ~6

## Constat
- `src/App.tsx:239-252` : `change(config)` s'applique au `config` capturé au rendu ; les réponses `saveConfig` sont appliquées dans leur ordre d'arrivée. Deux changements rapprochés : le second écrase le premier, ou l'écran revient à A et un C ultérieur réenregistre sans B. `updateConfigRef`/`configRef` (l.254-258) sont des contournements.
- `scan` est async côté Rust ; `refresh`/`sessions-changed`/`dropIfEmpty` (App.tsx:215-232, 815) appliquent la dernière réponse arrivée. Un vieux scan résolu après `markProjectArchived` fait désarchiver le projet par l'effet l.407-415.

## Piste
Store de config avec updater sur la valeur courante et sauvegardes sérialisées ; compteur de génération pour les scans.
