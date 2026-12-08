# Surveillance de `.scratch` et rafraîchissement

Status: done
Blocked by: 02

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Tant qu'une vue Chantier est ouverte, l'app surveille le `.scratch/` du projet (crate `notify`, déjà dans `Cargo.toml`), avec un anti-rebond court, et envoie un évènement qui fait relire et rafraîchir la vue.
- Arrêt de la surveillance à la fermeture du dernier onglet Chantier du projet et quand le module est désactivé.
- Création ou suppression de `.scratch` ou d'un lot prise en compte.
- Aucune écriture dans `.scratch`.

## Vérifications

- `cargo test` si la logique d'anti-rebond est isolable.
- À la main : modifier la ligne `Status:` d'un ticket dans un éditeur → la vue suit en moins d'une seconde ; ajouter un ticket → il apparaît.

## Comments

- Fait. Backend `src-tauri/src/chantier_watch.rs` : commandes `chantier_watch(project)` / `chantier_unwatch(project)` avec un compteur par projet (la surveillance s'arrête quand plus aucune vue ne la demande), et arrêt de toutes les surveillances quand on enregistre la configuration avec le module désactivé. Le dossier du projet est surveillé à plat (création / suppression de `.scratch`) et `.scratch` en profondeur, surveillance reposée si `.scratch` réapparaît. Anti-rebond : 150 ms de silence, 500 ms au plus pendant une rafale ; puis évènement `chantier-changed` (dossier du projet). `ChantierView` demande la surveillance au montage, la rend au démontage et relit le chantier à chaque évènement sans replier ni déplier les lots. Tests Rust : filtre des chemins et anti-rebond. Vérification à la main dans l'app pas encore faite.
