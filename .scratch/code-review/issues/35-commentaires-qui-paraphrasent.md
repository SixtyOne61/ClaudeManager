# ~900 lignes de commentaires qui paraphrasent le code

Status: needs-triage
Catégorie: commentaires — Gravité: basse — CONFIRMÉ
Lignes supprimables: ~900

## Règle retenue
Garder les en-têtes de module `//!` (et les en-têtes de fichier TS qui servent de carte), les **pourquoi** (contrainte non évidente, contournement, invariant, renvoi ADR). Supprimer ce qui paraphrase le nom ou le code, les bannières `// ---- Section ----`, et les doublons entre en-tête et JSDoc.

## Estimation par zone
| Zone | Lignes |
|---|---|
| Rust cœur (lib ~45, config ~40, conversation ~20, pty ~15, sessions ~15, activity ~15, messages ~12, actions ~10, context ~5) | ~180 |
| Rust review/ + vcs/ + worktrees | ~105 |
| Rust autres (search ~24, suggestions ~20, commands_list ~20, chantier ~15, limits ~14, hubs/skills/usage ~10 chacun…) | ~180 |
| App.tsx ~35, api.ts ~25, TerminalView ~20, TerminalTabs ~20 (StackProps recopie les Props de TerminalView), Sidebar ~15, ProjectView ~15, ConversationView ~8 | ~140 |
| Autres composants + i18n (Settings ~9, translate ~8, i18n/index ~8, ConversationFooter ~7…) | ~60 |
| modules/ + TS racine (suggestions ~20, conversation ~20, loop ~15, ChantierView ~12, queueRunner ~10, queue ~10, sections ~10, questionPrompt ~10…) | ~230 |

## Exemples représentatifs
- `/// Date avant laquelle une archive est expirée.` sur `fn cutoff`
- `/// Retire une conversation d'un hub.`, `/// Une review.`, `/// Un fil de commentaire.`
- `/** Le module Review est-il activé ? */` (×3 modules)
- « enregistré quand le champ perd le focus » ×4 dans Settings.tsx
- docs de variantes `State`/`Kind` d'activity.rs déjà couvertes par le tableau de l'en-tête
- `request.rs` : doc qui recopie les valeurs 1 500 / 3 000 / 8 000 des constantes (deviendra fausse)
- historique `CONFIG_VERSION` de 19 lignes (tiendrait en 5)

## Piste
Faire par fichier, en même temps que les tickets 21 (commentaires faux) et de redondance qui touchent le même fichier.
