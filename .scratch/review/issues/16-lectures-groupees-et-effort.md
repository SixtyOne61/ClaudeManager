# Coût du reviewer : lectures groupées et réglage d'effort

Status: resolved

## Pourquoi

Chaque appel d'outil isolé fait relire tout le contexte du reviewer. On veut réduire ce coût sans baisser la qualité par défaut.

## Ce qu'on veut

- Le premier message demande au reviewer de grouper ses lectures indépendantes, sans limiter ce qu'il lit. La consigne est hors du pitch : elle vaut aussi avec un pitch personnalisé ou un reviewer spécialisé.
- Un réglage général « Effort du reviewer » (`--effort`). Par défaut, rien n'est passé : comportement inchangé. L'`effort:` déclaré par un reviewer spécialisé est prioritaire.

## Écarté

- Imposer un effort `medium`, limiter l'exploration ou ne signaler que du `blocking` : la review trouverait moins de problèmes.

## Comments

Gain non mesuré : aucune vraie review à comparer. À suivre avec le coût affiché dans le bandeau.
