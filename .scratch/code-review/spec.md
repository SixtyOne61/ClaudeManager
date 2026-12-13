# Review de code complète — décembre 2026 (v0.18.4)

Status: done

## Périmètre et méthode
- Tout le code source de production (~54 700 lignes : `src-tauri/src`, `src`, `styles.css`, `scripts/`). Tests et `devMock.ts` relus seulement pour le code mort.
- Outils : `tsc` strict (0 erreur), `vitest` (316/316), `npm run i18n:check` (3 faux positifs, ticket 14), `cargo clippy -W pedantic` (bruit de style surtout ; points utiles intégrés aux tickets), `knip` (ticket 24), contrôle des commandes Tauri et des méthodes de `api` jamais appelées.
- Relecture : 6 relecteurs en parallèle (cœur Rust ; review/vcs ; autres modules Rust ; App + gros composants ; autres composants + i18n ; modules + TS racine). Les bugs de gravité haute et moyenne ont été revérifiés à la source.
- Aucune correction appliquée : rapport seulement.

## Gain estimé
**≈ 2 000 lignes supprimables (~3,7 % de la base)**, dont ≈ 900 de commentaires, ≈ 850 de redondances, ≈ 100 de code mort, ≈ 200 de plomberie (refontes à discuter).

## Tickets

### Bugs — gravité haute
- [01](issues/01-config-illisible-ecrasee.md) Config illisible remplacée par une config vide puis écrasée
- [02](issues/02-message-auteur-valide-une-permission.md) Un message envoyé à l'auteur peut valider une permission en attente

### Bugs — gravité moyenne
- [03](issues/03-settings-local-json-ecrase.md) settings.local.json écrasé si sa lecture échoue
- [04](issues/04-git-diff-prefixes-utilisateur.md) Diffs vides avec `diff.mnemonicPrefix` / `noprefix`
- [05](issues/05-panics-decoupage-utf8.md) Panics par découpage UTF-8 (export, vcs, ids)
- [06](issues/06-review-iteration-depasse-le-maximum.md) Review : « itération 4 sur 3 »
- [07](issues/07-reprise-apres-limite-a-l-aveugle.md) Chantier : reprise après limite à l'aveugle
- [08](issues/08-restauration-archive-partielle.md) Restauration partielle / hub non détaché
- [09](issues/09-watcher-sans-dossier-projects.md) Pas de surveillance si `~/.claude/projects` absent
- [10](issues/10-verrous-tenus-pendant-des-io.md) Verrous tenus pendant des I/O
- [11](issues/11-updateconfig-et-scans-concurrents.md) updateConfig et scans concurrents
- [12](issues/12-p4-ligne-de-commande-trop-longue.md) p4 : ligne de commande trop longue
- [13](issues/13-annulation-claude-p-sans-effet.md) Annulation de `claude -p` sans effet (npm)
- [14](issues/14-i18n-check-faux-positif.md) Contrôle i18n rouge en permanence
- [15](issues/15-traduction-lancee-deux-fois.md) Traduction lancée deux fois

### Bugs — gravité basse
- [16](issues/16-usage-jours-et-changement-d-heure.md) Usage : jours décalés au changement d'heure
- [17](issues/17-review-donnees-perdues-en-silence.md) Review : erreurs avalées
- [18](issues/18-guillemets-et-injection-shell.md) Guillemets et injection shell
- [19](issues/19-bugs-interface-mineurs.md) Petits bugs d'interface
- [20](issues/20-bugs-backend-mineurs.md) Petits bugs backend
- [21](issues/21-commentaires-faux-ou-obsoletes.md) Commentaires faux, obsolètes, écarts au GLOSSARY

### Code mort
- [22](issues/22-code-mort.md) Code mort prouvé (~75)
- [23](issues/23-replis-ts-qui-doublent-serde-default.md) Replis TS qui doublent serde(default) (~30)
- [24](issues/24-exports-inutiles.md) ~57 exports en trop

### Redondances
- [25](issues/25-menus-de-saisie-dupliques.md) Menus de saisie /, @, reviewer (~140)
- [26](issues/26-sections-dupliquees-sidebar-projectview.md) Sections Sidebar / ProjectView (~110)
- [27](issues/27-popover-clic-exterieur-echap.md) Popover clic extérieur / Échap (~55)
- [28](issues/28-lancement-de-processus-rust.md) Lancement de processus Rust (~80)
- [29](issues/29-lecteurs-jsonl-rust.md) Lecteurs `.jsonl` Rust (~75)
- [30](issues/30-utilitaires-rust-recopies.md) Utilitaires Rust recopiés (~90)
- [31](issues/31-regles-dupliquees-rust-ts.md) Règles dupliquées Rust / TS (~45)
- [32](issues/32-settings-numbersetting-et-registre-modules.md) Réglages : NumberSetting, registre des modules (~60)
- [33](issues/33-archivage-restauration-dupliques.md) Archivage / restauration (~60)
- [34](issues/34-utilitaires-ts-recopies.md) Utilitaires TS recopiés (~150)

### Commentaires
- [35](issues/35-commentaires-qui-paraphrasent.md) ~900 lignes qui paraphrasent le code

### Fonctionnalités mal gérées (à discuter)
- [36](issues/36-app-tsx-composant-dieu.md) App.tsx composant-dieu
- [37](issues/37-config-ecrasee-par-copies-perimees.md) save_config / scan et copies périmées
- [38](issues/38-polling-et-timers-cote-interface.md) Polling et minuteurs côté interface
- [39](issues/39-stockages-jamais-purges.md) Stockages jamais purgés
- [40](issues/40-textes-en-francais-cote-backend.md) Textes français côté backend
- [41](issues/41-terminalview-automates-entremeles.md) TerminalView : automates entremêlés

### Suivis (ouverts après la clôture)
- [42](issues/42-terminalview-props.md) TerminalView : 22 props
- [43](issues/43-knip-dans-le-projet.md) Ajouter knip au projet

## Ordre de correction suggéré
1. Bugs 01, 02, 03 (perte de données / action non voulue).
2. Bugs 04–15.
3. Code mort + exports (22–24) : sans risque, rapide.
4. Redondances par fichier, en supprimant les commentaires (35) et en corrigeant les commentaires faux (21) dans le même passage.
5. Refontes 36–41 après discussion.
