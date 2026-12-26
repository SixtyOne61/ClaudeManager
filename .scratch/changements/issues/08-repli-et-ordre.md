# Replier l'accessoire et ordonner les fichiers

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Fonction pure qui classe un fichier : code, test, documentation ou configuration, et dit s'il se replie d'office, avec la raison.
- Repliés : fichiers de lock connus, fichiers marqués comme générés (`@generated`, `DO NOT EDIT` dans les premières lignes, `linguist-generated` de `.gitattributes`), changements de blancs seuls.
- Dans le doute, un fichier est du code et reste déplié.
- Ordre de la liste et du diff : code, tests, documentation et configuration, puis alphabétique.
- Les fichiers repliés restent dans la liste et dans les totaux.

## Vérifications

- Tests sur des chemins réels : TypeScript, Rust, C++ Unreal, lock npm et Cargo, Markdown, nom trompeur (`latest.ts`, `blockchain.lock.ts`).
