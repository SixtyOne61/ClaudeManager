# Replier l'accessoire et ordonner les fichiers

Status: done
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

## Comments

- Cœur : `src-tauri/src/changes_triage.rs` (`triage`, fonction pure). `changes_files` renvoie les fichiers déjà dans l'ordre de lecture, avec `folded` (`lock`, `generated`, `whitespace` ou null). L'ordre s'applique dans chaque groupe : « Origine incertaine » reste à part.
- La marque de code généré doit être dans un commentaire, dans les 20 premières lignes, et pas entre guillemets : un fichier qui la cite n'est pas replié.
- `-linguist-generated` dans `.gitattributes` garde un fichier déplié, même un lock. `.gitattributes` n'est lu qu'en git, pas en Perforce.
- Blancs seuls : calculé sur le diff brut, donc replié aussi quand « Ignorer les blancs » est désactivé. Une ligne déplacée ou jointe à une autre n'est pas un changement de blancs. Un changement d'indentation seul est replié, même en Python. Hors UTF-8, le diff décodé peut cacher un changement (`é` devenu `è`) : en git, les octets sans blancs doivent être égaux ; en Perforce, le fichier reste déplié.
- Le repli d'office vaut aussi pour un seul tour. Il ne marque pas le fichier comme lu : la touche L y passe comme sur les autres.
- L'affichage est dans `DiffView.tsx` (`Folding`, séparé de `Reading`) ; la fenêtre de review ne l'utilise pas.
