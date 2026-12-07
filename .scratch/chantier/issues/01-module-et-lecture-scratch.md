# Module Chantier et lecture de `.scratch`

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Module `chantier` déclaré comme Review et Skills : `Config::modules.chantier` (`enabled: false` par défaut, `#[serde(default)]`, pas de migration), entrée dans `src/modules/index.ts`, textes `chantier.module.label` (« Chantier » / « Board ») et `chantier.module.description` en FR et EN.
- Commande Tauri qui lit le `.scratch/` d'un projet et renvoie les lots et leurs tickets, selon la section « Lecture de `.scratch` » de la spec :
  - lot : dossier, type (phase si `phase-*`, sinon feature), titre, chemin de la spec si elle existe ;
  - ticket : numéro, titre, chemin relatif, statut brut, groupe (à faire / en cours / fait / wontfix), numéros bloquants, bloqué ou non.
- Refus (liste vide) quand le module est désactivé ; projet sans `.scratch` → « pas de chantier ».
- Le statut *en cours* par conversation liée n'est pas calculé ici (ticket 05).

## Vérifications

- Tests Rust sur des dossiers de test : titres (phase, feature, sans spec), statuts connus / inconnus / absents / casse, `Blocked by` (`none`, `08 (done)`, `02, 03`, `all`, numéro inexistant), calcul de « bloqué », lot sans `issues/`.
- `npm run build`, `npm run i18n:check`, `cargo test`.

## Comments
