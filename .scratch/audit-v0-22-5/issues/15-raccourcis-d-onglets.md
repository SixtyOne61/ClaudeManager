# Raccourcis clavier pour les onglets

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : UX.

## Constat

Les seuls raccourcis globaux sont Ctrl+K et Ctrl+Maj+F (`src/App.tsx`).

## Ce qu'on veut

| Action | Raccourci proposé |
|---|---|
| Onglet suivant / précédent | Ctrl+Tab / Ctrl+Maj+Tab |
| Fermer l'onglet | Ctrl+Maj+W |
| Nouvelle conversation du projet courant | Ctrl+Maj+N |

- Ctrl+W et Ctrl+N restent au terminal : le shell et Claude Code peuvent s'en servir. Vérifier aussi que WebView2 laisse passer les raccourcis proposés, et prévoir l'équivalent sur Mac.
- Ils marchent quand le terminal a le focus, jamais par-dessus une boîte de dialogue.
- Fermer passe par la confirmation existante si l'agent travaille.
- L'ordre suit celui affiché, groupes compris.
- Raccourcis indiqués dans les infobulles, la palette et le README.

## Vérifications

- Essai réel avec le focus dans la zone de saisie, puis dans le terminal.
