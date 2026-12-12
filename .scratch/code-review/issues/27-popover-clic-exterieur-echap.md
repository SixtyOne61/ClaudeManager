# « Fermer au clic extérieur ou sur Échap » réécrit 6 fois

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~55

## Constat
Même effet `mousedown` + `keydown` (~13 lignes) dans ColorPicker.tsx:21-33, ProjectMenu.tsx:28-40, ConversationFooter.tsx:199-211, Sidebar.tsx:563-591 (MoreMenu, qui réutilise même la classe `color-picker`), ProjectView.tsx:905-948 (SectionMenu), et une variante dans ContextMenu.tsx:24-41.

## Piste
Hook `usePopover()` → `{ open, setOpen, ref }`.
