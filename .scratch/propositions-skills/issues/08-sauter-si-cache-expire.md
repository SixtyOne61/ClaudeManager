# Analyse : sauter les grosses conversations dont le cache a expiré

Status: resolved

## Pourquoi

L'ADR 0003 suppose que le contexte de la conversation est encore dans le cache de prompt au moment de **Terminer**. Ce n'est vrai que si le dernier tour date de moins de 5 minutes environ, la durée de vie du cache. Au-delà, toute la conversation est relue sans cache (ce qui peut faire 100 000 tokens ou plus) pour produire une ligne de JSON.

Décision : on mesure l'âge du dernier tour et la taille du contexte dans le `.jsonl`. Une conversation **à la fois ancienne et grosse** n'est pas analysée. Les petites et moyennes le sont toujours, car leur relecture coûte peu.

## Ce qu'on veut

- **Âge :** il se mesure depuis l'horodatage de la dernière réponse de l'agent dans le `.jsonl`.
- **Taille du contexte :** elle se lit dans le `usage` de cette dernière réponse (`input_tokens + cache_creation_input_tokens + cache_read_input_tokens`, voir `conversation::Usage`).
- **Règle :** l'analyse est sautée si l'âge dépasse `CACHE_TTL_MS` (5 min) **et** si la taille dépasse `LARGE_CONTEXT_TOKENS`.
  - Les deux seuils sont des constantes nommées dans `skills.rs`, pas des réglages.
  - Proposition de départ pour `LARGE_CONTEXT_TOKENS` : 60 000.
- **Pas d'information** (pas d'horodatage ni de `usage` lisibles) : on analyse, comme aujourd'hui.
- **Saut :** il est silencieux, comme au ticket 06, et se fait dans le même contrôle (`skills_should_analyse`).
- **Documentation :**
  - mettre à jour l'ADR 0003, section « Conséquences » : l'analyse est sautée quand le cache a probablement expiré sur une grosse conversation ;
  - mettre à jour la spec, section « Analyse de fin de conversation ».

## Vérifications

- Tests Rust de la règle (pure, avec `now` en paramètre) :
  - récente et grosse → analysée ;
  - ancienne et petite → analysée ;
  - ancienne et grosse → sautée ;
  - sans `usage` → analysée.
- `cargo test`, `npm run build`.

## Comments

Fait : `Meta.usage_at` (horodatage de la dernière réponse, non sérialisé vers l'interface) dans conversation.rs ; `skills::cache_expired_on_large` (constantes `CACHE_TTL_MS` = 5 min, `LARGE_CONTEXT_TOKENS` = 60 000), dans le même contrôle `skills_should_analyse`. ADR 0003 (« Conséquences ») et spec mises à jour. Test : `skips_large_conversations_whose_cache_expired`.
