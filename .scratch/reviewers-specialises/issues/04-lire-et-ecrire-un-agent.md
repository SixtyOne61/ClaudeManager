# Lire et écrire un fichier d'agent sans rien perdre

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md) · Décision : [ADR 0010](../../../docs/adr/0010-l-app-ecrit-les-agents-de-claude-code.md)

## Ce qu'on veut

- Dans `src-tauri/src/review/agents.rs`, une représentation éditable d'un fichier d'agent : nom, description, modèle (optionnel), prompt (corps), et **tout le reste de l'en-tête conservé tel quel** (autres clés, ordre, commentaires), plus les fins de ligne d'origine.
- Fonctions pures, testées :
  - lire un fichier en cette représentation ;
  - réécrire un fichier existant en ne changeant que les champs modifiés ;
  - produire un nouveau fichier (`name`, `description`, `tools: Read, Grep, Glob`, `model` s'il est choisi, prompt ; LF) ;
  - valider : nom en minuscules, chiffres et tirets, non vide ; description non vide ; nom libre dans l'emplacement.
- Commandes Tauri :
  - `read_reviewer_agent(path)` → champs + empreinte du contenu ;
  - `save_reviewer_agent(location, cwd, original_path?, fields, fingerprint?)` : refusé si le fichier a changé depuis l'empreinte ; renommage = nouveau fichier puis suppression de l'ancien ; crée `.claude/agents/` si besoin ;
  - `delete_reviewer_agent(path, fingerprint)`.
- Écriture UTF-8 sans BOM.
- Projet en p4 (couche de gestion de versions du cœur, ADR 0005) : `p4 edit` avant de modifier, `p4 add` après création, `p4 delete` pour supprimer, dans la changelist par défaut ; renommage par `p4 move` si le fichier est suivi. Résultat renvoyé pour être affiché. En git ou sans gestion de versions : écriture seule.
- Écrire uniquement sous un dossier `agents` attendu (personnel ou `.claude/agents` du projet) : tout autre chemin est refusé.

## Vérifications

- Tests Rust : aller-retour sans modification = octets identiques ; clé inconnue, commentaire et CRLF conservés ; changement du seul modèle (ajout, modification, retrait de la ligne) ; nouveau fichier ; noms invalides ; conflit d'empreinte ; chemin hors d'un dossier `agents` refusé.
- À la main sur un projet p4 : fichier ouvert dans la changelist par défaut.
