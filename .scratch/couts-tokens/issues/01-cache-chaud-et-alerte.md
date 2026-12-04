# Cache encore chaud : compte à rebours et alerte avant envoi

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Le backend expose dans `Meta` l'heure de la dernière réponse principale (hors sous-agent) et la durée de vie du cache (`cache_ttl_ms`) ; le contexte est déjà connu (`ConversationFooter`).
- **Pied de conversation** : une pastille « Cache : 3 min » (verte) qui décompte, « Cache expiré » (grise) ensuite. Infobulle : explication courte (la prochaine question relira tout le contexte au plein tarif). Masquée tant qu'il n'y a pas de réponse.
- **Alerte avant envoi** : si le cache a probablement expiré et que le contexte dépasse un seuil (60 000 jetons par défaut, réglable dans *Suggestions*), le premier envoi affiche une carte au-dessus de la zone de saisie : « Ce message relira ~180 k jetons sans cache. » avec **Envoyer quand même**, **Hand off** (action existante) et **Annuler**. Une case « Ne plus prévenir pour cette conversation ».
- Réglage *Suggestions* : activer / couper l'alerte, seuil.
- Rien de tout ça pendant la boucle de review ou un hand off.

## Vérifications

- Tests Rust (Meta) ; test unitaire de la décision d'alerte (fonction pure TS). `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec une conversation au cache expiré.
