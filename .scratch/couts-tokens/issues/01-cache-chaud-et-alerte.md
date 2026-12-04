# Cache encore chaud : compte à rebours et alerte avant envoi

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Le backend expose dans `Meta` l'heure de la dernière réponse principale (hors sous-agent) et la durée de vie du cache (`cache_ttl_ms`) ; le contexte est déjà connu (`ConversationFooter`).
- **Pied de conversation** : une pastille « Cache : 3 min » (verte) qui décompte, « Cache expiré » (grise) ensuite. Infobulle : explication courte (la prochaine question relira tout le contexte au plein tarif). Masquée tant qu'il n'y a pas de réponse.
- **Alerte avant envoi** : si le cache a probablement expiré et que le contexte dépasse un seuil (60 000 jetons par défaut, réglable dans *Suggestions*), le premier envoi affiche une carte au-dessus de la zone de saisie : « Ce message relira ~180 k jetons sans cache. » avec **Envoyer quand même**, **Hand off** (action existante) et **Annuler**. Une case « Ne plus prévenir pour cette conversation ».
- Réglage *Suggestions* : activer / couper l'alerte, seuil.
- Rien de tout ça pendant la boucle de review ou un hand off.

## Vérifications

- Tests Rust (Meta) ; test unitaire de la décision d'alerte (fonction pure TS). `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec une conversation au cache expiré.

## Comments

Implémenté :

- **Backend** : `cache_ttl_ms` et les constantes `CACHE_TTL_*` déplacées de `skills.rs` vers `conversation.rs` (réexportées dans `skills.rs`, comportement inchangé). `Meta` envoie maintenant `usageAt` (heure de la dernière réponse, sous-agents exclus) et `cacheTtlMs` (présent seulement quand la partie lue a écrit en cache, sinon l'interface garde la valeur précédente). Test : `exposes_last_reply_time_and_cache_ttl`.
- **Réglage** : `SuggestionSettings::cache_alert_tokens` (60 000 par défaut, `serde(default)` du struct, `CONFIG_VERSION` inchangée). Règle `cache` dans `SUGGESTION_RULES` (sans bandeau) : case dans *Suggestions* + champ « Contexte de plus de … jetons ». « Ne plus prévenir pour cette conversation » est enregistré comme suggestion ignorée (`dismissedSuggestions.cache`).
- **Décision** : `src/cacheWarning.ts` (fonctions pures, testées dans `src/__tests__/cacheWarning.test.ts`) : `cacheState`, `cacheWarningTokens` (expiré **et** contexte > seuil, comme `cache_expired_on_large`), `formatRemaining`. Durée de vie inconnue : 5 minutes, comme côté Rust.
- **Pied** : pastille « Cache : 3 min » (verte, décompte à la seconde) puis « Cache expiré » (grise), masquée sans réponse.
- **Alerte** : carte au-dessus de la zone de saisie (`ConversationInput`, prop `cacheGuard`) avec *Envoyer quand même*, *Hand off*, *Annuler* et la case. Pas d'alerte pour les commandes `/…` (la plupart ne passent pas par le modèle), ni pendant un hand off ou une boucle de review (auteur ou reviewer) : `cacheGuard` n'est alors pas fourni par `TerminalView`.
- **devMock** : « Refonte de la page d'accueil » (SiteVitrine, 1 h) a un cache expiré et ~144 k jetons de contexte ; « Ouverte dans Desktop » (JeuDeCartes, 30 s) décompte.

Non vérifié : rendu réel dans `npm run dev` / l'app Tauri (pas de serveur lancé).
