# Autocomplétion `@fichier` dans la zone de saisie

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vérifier d'abord qu'elle n'existe pas déjà (`ConversationInput`, `SlashMenu`, `attachments.ts`). Si elle existe, compléter ce qui manque et le dire.
- Taper `@` dans la zone de saisie ouvre un menu (même composant visuel que `SlashMenu`) listant les fichiers du dossier de la conversation, filtrés en flou au fil de la frappe.
- Liste fournie par le backend : parcours du dossier en respectant `.gitignore` (crate `ignore`), limité (ex. 20 000 fichiers, profondeur raisonnable), mis en cache par dossier quelques secondes.
- Choix → insère `@chemin/relatif` (syntaxe comprise par Claude Code).

## Vérifications

- Test Rust du parcours (gitignore respecté). `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts`.
