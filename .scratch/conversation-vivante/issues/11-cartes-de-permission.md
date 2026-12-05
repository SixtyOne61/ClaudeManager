# Demandes de permission en cartes dans la conversation

Status: resolved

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

## Comments

Fait :

- `activity.rs` : `Activity.request` facultatif (`PermissionRequest` : `toolName`, `toolInput` dont les textes sont raccourcis à 20 000 caractères au total, `toolUseId`, `truncated`), rempli par `PermissionRequest` (AskUserQuestion compris, pour le ticket 13). La `Notification` permission_prompt qui suit garde la demande (`carry_request`, relit le fichier d'état précédent dans `run_hook`). Anciens fichiers lus sans demande. Tests : `keeps_permission_request`, `truncates_long_request`, `reads_old_and_new_state_files`.
- `conversation.rs` : `tool_preview` (même calcul que la conversation, différence de code comprise), exposé par la commande `conversation_tool_preview` (`lib.rs`).
- `config.rs` / `api.ts` / `Settings.tsx` : réglage *Affichage* « Demandes de permission dans la conversation » (`permissionCards`, vrai par défaut), transmis par `App.tsx` → `TerminalStack` → `TerminalView`.
- `src/permissionPrompt.ts` (fonctions pures, `src/__tests__/permissionPrompt.test.ts`) : `parsePermissionPrompt` (boîte 2.x à trait d'ouverture et ancienne boîte encadrée de │, cadre intérieur d'Edit sauté, curseur ❯/›/>, lignes vides, libellé coupé sur deux lignes recollé, pied « Esc to cancel », refus d'une simple liste numérotée ou d'une boîte remontée dans l'historique) ; `permissionContent` (Bash, Edit/MultiEdit/Write, WebFetch, WebSearch, ExitPlanMode, MCP et autres en JSON) ; `stepPermissionWatch` (lecture → carte, repli après 1,5 s, réponse en attente, réactivation après 3 s si la même boîte est encore là, fermeture après 3 lectures vides).
- `PermissionCard.tsx` : en-tête « Claude demande la permission » + nom lisible de l'outil (`toolDisplay` de `ConversationActions`), contenu (commande, chemin + `DiffView` réutilisé, URL, JSON), question et une ligne par option avec son libellé exact (option « No… » en rouge), « Ouvrir le terminal » toujours là. Aucun focus d'office ; la carte prend le focus au clic, chiffres 1-9 et Échap seulement alors.
- `TerminalView.tsx` : sur *action requise* / permission (pas les questions), la carte remplace la zone de saisie (carte d'attente pendant la lecture, la zone de saisie reste cachée) au lieu de faire remonter le terminal ; repli sur le terminal si rien n'est reconnu en 1,5 s ou si le réglage est coupé. Clic → `answerKeys` (flèches puis Entrée), carte grisée jusqu'au hook suivant. Refus (option « No… » ou Échap) → la zone de saisie revient avec le focus (`focusSignal`). Garde dans `send` : tant qu'une boîte de permission est à l'écran (état permission), rien n'est envoyé au terminal (le texte reste dans la zone) et la carte revient — Entrée dans la zone de saisie ne valide jamais une permission.
- Review : la boucle se met toujours en pause (inchangé) ; textes du bandeau sans « dans le terminal ». Notifications : inchangées.
- `devMock.ts` : un message contenant « permission » finit (après 5 s) sur une fausse boîte dans le faux terminal + état permission avec `request`. Variantes : « permission edit », « permission write », « permission web », « permission mcp », « permission inconnue » (boîte illisible → repli sur le terminal, touches o/n). Flèches/Entrée/chiffres/Échap pris en compte : Oui → « en cours » puis fin de tour ; Non → retour à la saisie sans hook (comme Claude Code). `conversation_tool_preview` simulé.
- GLOSSARY : **Carte de permission**.

Reste à vérifier avec un vrai `claude` (`npm run tauri dev`), non fait ici :

- Le format réel de la boîte selon la version installée (titre, question, libellés, pied, largeur étroite qui coupe les libellés) : les écrans des tests sont reconstitués, pas capturés. Si une boîte n'est pas lue, le terminal remonte (repli) — à vérifier aussi.
- Bash, Edit (différence affichée), Write, WebFetch, outil MCP ; « Yes, and don't ask again… » (la règle est bien enregistrée par Claude Code) ; refus avec consigne : après « No, and tell Claude… », Claude Code attend un message sans hook (état toujours « action requise » jusqu'au message suivant) — vérifier que la consigne tapée part bien.
- Que les flèches envoyées d'un bloc (`\x1b[B\x1b[B\r`) sont bien comprises par Claude Code (déjà le cas pour `ConfirmCard`).
- Plan mode (`ExitPlanMode`) : boîte à options différentes, lue si elle a le même format, sinon repli.
- Plusieurs permissions de suite (outils en parallèle) : la carte passe d'une boîte à l'autre.

- 2026-12-05 : la carte de permission, quand elle est haute (différence de code), réduisait le terminal caché et la boîte devenait illisible. Le terminal garde désormais sa taille tant que la carte est affichée (même correctif que la carte de questions du ticket 13). Vérifié dans `npm run dev` (« permission edit », fenêtre 800×600) : 35 lignes gardées pendant la carte, réajustement après la réponse.
