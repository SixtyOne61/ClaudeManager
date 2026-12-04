# Suggestion « reprise sans cache »

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Nouvelle règle du moteur de suggestions (`RULE_COLD_RESUME`) : à l'ouverture (reprise) d'une conversation dont le cache a probablement expiré et dont le contexte dépasse le seuil du ticket 01, proposer un **hand off** au lieu de continuer (bandeau 💡 habituel, bouton d'action, Ignorer).
- Coupable dans les réglages *Suggestions*, comme les autres règles.
- Si le ticket 01 est fait, partager son seuil et sa fonction de décision.

## Vérifications

- Test Rust de la règle ; `cargo test`, `npm run build`, `npm run i18n:check`.
