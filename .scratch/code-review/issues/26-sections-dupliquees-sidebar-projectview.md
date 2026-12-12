# Arbre de sections dupliqué entre ProjectView et la barre latérale

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~110

## Constat
- `collision` : ProjectView.tsx:377-412 / Sidebar.tsx:648-683 (36 lignes identiques)
- branche « section » de `onDragEnd` : ProjectView 419-423 / Sidebar 690-694
- `SectionBlock` : ProjectView 756-844 / Sidebar 876-945 (~70 lignes)
- dialogues « nouvelle section / renommer » : ProjectView 707-748 / Sidebar 790-812
- `confirmDelete` : ProjectView 437-453 / Sidebar 627-641

Les copies ont déjà divergé : dans la Sidebar, supprimer une section vide affiche « ses conversations iront dans X » (pas de branche `deleteConfirm`).

## Piste
Module `SectionTree` partagé, paramétré par le rendu des lignes et la sélection.
