# Demandes de permission en cartes dans la conversation

Status: ready-for-agent

Spec : [../spec.md](../spec.md) · Décision : [ADR 0008](../../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md)

## Constat

Sur une permission (état *action requise*, `Kind::Permission`), `TerminalView.tsx` fait remonter le terminal intégré (`TerminalUp = "permission"`). Le hook `PermissionRequest` (`activity.rs`) ne garde que `tool_name` dans `detail`.

## Ce qu'on veut

1. **Backend** : le fichier d'état garde aussi, pour `PermissionRequest` (et `Notification` permission_prompt quand c'est possible), un résumé de la demande : `tool_name`, `tool_input` tronqué (ex. 20 000 caractères au total) et `tool_use_id`. Champ facultatif (`#[serde(default, skip_serializing_if…)]`), anciens fichiers toujours lus. Tests Rust.
2. **Lecture de la boîte** : fonction pure (dans `terminalPrompt.ts` ou un nouveau fichier) qui lit sur l'écran du terminal la boîte de permission de Claude Code (titre/question, options numérotées avec le curseur `❯`, pied éventuel), sur le modèle de `parseConfirmPrompt`. Tests Vitest avec des écrans réalistes (Bash, Edit, Write, WebFetch, MCP) dans `src/__tests__/`. Format attendu de Claude Code, à confirmer et à tolérer :
   ```
   Bash command
     npm test
     Run the test suite
   Do you want to proceed?
   ❯ 1. Yes
     2. Yes, and don't ask again for npm test commands in C:\…
     3. No, and tell Claude what to do differently (esc)
   ```
3. **Carte** (`PermissionCard`, à côté de `ConfirmCard`) à la place de la zone de saisie :
   - en-tête « Claude demande la permission » + nom lisible de l'outil ;
   - contenu de la demande lu dans `tool_input` : commande Bash (bloc de code) + description ; Edit/MultiEdit/Write : chemin + différence de code (réutiliser le rendu des différences de `ConversationActions` ; le calcul existe côté Rust dans `conversation.rs`, l'exposer si besoin) ; WebFetch/WebSearch : URL / requête ; MCP et autres : nom + arguments JSON lisibles ;
   - une ligne de bouton par option lue sur l'écran, libellé exact de Claude Code, l'option « non » marquée visuellement ; aucun focus automatique sur une option positive ; raccourcis chiffres 1-9 seulement quand la carte a le focus ;
   - **Ouvrir le terminal** toujours présent.
   - Un clic envoie les touches (`answerKeys` : flèches puis Entrée), puis la carte se met en attente jusqu'au changement d'état (hook suivant) ; si l'écran montre toujours la même boîte après 3 s, la carte se réactive.
   - L'option « No, and tell Claude what to do differently » : après le clic, la zone de saisie revient avec le focus pour que l'utilisateur écrive la consigne (Claude Code attend alors un message).
4. **Repli** : si aucune boîte n'est reconnue dans ~1,5 s après le passage à *action requise* / permission, ou si le réglage est coupé, le terminal remonte comme aujourd'hui.
5. **Réglage** *Affichage* : « Demandes de permission dans la conversation » (`permission_cards`, par défaut `true`).
6. **Notifications système** (ticket 02, déjà fusionné) : inchangées.
7. `devMock.ts` : le faux terminal simule une demande de permission (écran + état) pour voir la carte dans `npm run dev`, et réagit aux touches.
8. GLOSSARY : terme **Carte de permission**.

## Hors de ce ticket

- `AskUserQuestion` : ticket 13.

## Vérifications

- `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`.
- À la main dans `npm run tauri dev` avec un vrai `claude` : Bash, Edit, refus avec consigne, « ne plus demander », repli si le format n'est pas reconnu. Noter dans les commentaires ce qui n'a pas pu être vérifié.
