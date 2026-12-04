# Export Markdown d'une conversation

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Menu de la conversation (barre latérale et onglet) : « Exporter en Markdown… ».
- Boîte d'enregistrement (`@tauri-apps/plugin-dialog`, `save`), nom proposé = titre nettoyé + `.md`.
- Contenu : titre, projet, date ; messages de l'utilisateur et réponses de Claude ; actions résumées en une ligne (`> 🔧 Edit src/x.ts`) ; résultats d'outils omis ; messages entre conversations gardés.
- Le fichier est écrit par le backend (commande Tauri) à partir du `.jsonl` complet (pas seulement la partie affichée).

## Vérifications

- Test Rust de la conversion sur une petite conversation. `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

- **Backend** : nouvelle commande `conversation_export` (lib.rs) et module `src-tauri/src/export.rs` (`to_markdown`). Le `.jsonl` est relu en entier par `conversation::read_all` (même lecture que `read_chunk`, sans la limite des 4 derniers Mo) ; la date vient de `sessions::read_session` (première ligne datée, `AAAA-MM-JJ HH:MM UTC`).
- **Contenu** : `# titre`, projet et date ; sections `## Vous` / `## Claude` (titre seulement au changement de rôle) ; commandes `/…` en code ; une ligne par action `> 🔧 Outil cible` (chemin relatif au répertoire de travail quand il est dedans, 160 caractères au plus) ; messages entre conversations en `**✉️ Message envoyé à / reçu de …**` + texte. Omis : résultats d'outils, raisonnement, remarques (interruption, compactage, sortie de commande), sous-agents. Libellés envoyés par l'interface (FR / EN).
- **Interface** : clic droit sur une conversation de la barre latérale (vue Conversations) ou sur un onglet → « Exporter en Markdown… » (`ContextMenu.tsx`, nouveau). Boîte `save` (`dialog:allow-save` ajouté aux capacités), nom proposé par `exportFileName` (caractères interdits retirés, 80 caractères, noms réservés Windows) ; toast avec le chemin, erreurs codées `error.export.*`.
- **Faux backend** : `plugin:dialog|save` renvoie `C:\Exports\<nom>.md`, `conversation_export` ne fait rien.
- **Vérifié** : `cargo test` (270 ok, dont 3 d'export sur une petite conversation écrite dans un fichier), `npx vitest run` (141 ok), `npm run build`, `npm run i18n:check` ; menu et toast vus dans le navigateur (serveur de dev déjà lancé, faux backend).
- **Non vérifié** : écriture réelle du fichier et boîte d'enregistrement native dans l'app Tauri ; rendu du Markdown exporté dans un éditeur externe.
