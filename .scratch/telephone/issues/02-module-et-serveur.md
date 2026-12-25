# Module Téléphone et serveur local

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md), sections « Architecture » et « Sécurité »

## Ce qu'on veut

- Module **Téléphone** dans l'onglet Modules, désactivé par défaut, avec son propre onglet de réglages.
- Module actif : un serveur écoute sur `127.0.0.1` seulement et sert une page mobile vide. Désactivé ou app fermée : il s'arrête. Port occupé : erreur lisible dans les réglages.
- Seconde entrée de build pour la webapp, embarquée dans l'app.
- Contrôle d'accès en place dès ce ticket : sans téléphone appairé, tout est refusé sauf l'appairage et les fichiers statiques (page, icônes, manifeste, service worker), qui ne contiennent aucune donnée.
- `Host` vérifié sur toute requête. `Origin` exact (schéma, hôte, port) exigé sur toute action et à l'ouverture du canal en direct ; absent : refus. Aucune action en GET, aucun CORS.
- En-têtes sur toutes les réponses : CSP `default-src 'none'`, scripts, connexions, manifeste et worker limités à `'self'`, styles et images au strict nécessaire, aucun script en ligne, `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'` ; `X-Content-Type-Options: nosniff` ; `Referrer-Policy: no-referrer` ; `Cache-Control: no-store` sur les données.
- Taille des requêtes, nombre de connexions et délais plafonnés, y compris avant authentification.
- Liste fermée d'actions. Le téléphone n'envoie que des identifiants, et le PC en déduit les chemins parmi ceux qu'il connaît. `save_config`, `pty_write`, `attachment_preview` et tout `cwd` libre ne sont jamais relayés tels quels.
- Canal des changements en direct avec reconnexion.

## Vérifications

- Tests Rust : requête sans jeton, avec un mauvais jeton, d'une autre origine, action hors liste → refusées.
- Tests Rust : `Origin` absent ou d'un autre port, `Host` inconnu, requête trop grosse → refusés ; en-têtes présents sur chaque type de réponse.
- Le port n'est pas joignable depuis une autre machine du réseau local.
