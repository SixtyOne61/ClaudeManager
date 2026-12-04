# Export Markdown d'une conversation

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Menu de la conversation (barre latérale et onglet) : « Exporter en Markdown… ».
- Boîte d'enregistrement (`@tauri-apps/plugin-dialog`, `save`), nom proposé = titre nettoyé + `.md`.
- Contenu : titre, projet, date ; messages de l'utilisateur et réponses de Claude ; actions résumées en une ligne (`> 🔧 Edit src/x.ts`) ; résultats d'outils omis ; messages entre conversations gardés.
- Le fichier est écrit par le backend (commande Tauri) à partir du `.jsonl` complet (pas seulement la partie affichée).

## Vérifications

- Test Rust de la conversion sur une petite conversation. `cargo test`, `npm run build`, `npm run i18n:check`.
